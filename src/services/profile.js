/**
 * MEGASTORE — User Profile & Avatar Storage Service (`profiles` + `avatars` bucket)
 */

import { MallState, updateState } from '../core/state.js';
import { can, normalizeRole } from '../core/permissions.js';
import {
  createEphemeralAuthClient,
  formatSupabaseError,
  requireSupabase,
  SUPABASE_TIMEOUT_MS,
  withTimeout,
} from './supabaseClient.js';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

export async function fetchMyAssignedMalls(userId = MallState.user?.id) {
  if (!userId) return { malls: [], tableReady: true };
  const client = requireSupabase();
  const { data, error } = await withTimeout(
    client
      .from('user_malls')
      .select('mall_id, role, active')
      .eq('user_id', userId)
      .eq('active', true)
      .order('mall_id', { ascending: true }),
    SUPABASE_TIMEOUT_MS,
    'Assigned malls lookup'
  );

  if (error) {
    const code = String(error.code || '').toUpperCase();
    const msg = String(error.message || '').toLowerCase();
    if (
      code === 'PGRST205' ||
      code === '42P01' ||
      msg.includes('user_malls') && (msg.includes('does not exist') || msg.includes('schema cache'))
    ) {
      return { malls: ['MALL-001'], tableReady: false };
    }
    throw new Error(formatSupabaseError(error, 'loading your assigned malls'));
  }

  const malls = Array.from(
    new Set(
      (data || [])
        .map((row) => String(row.mall_id || '').trim().toUpperCase())
        .filter((id) => id && id !== 'ALL')
    )
  );
  return { malls, tableReady: true };
}

export async function listAllProfiles() {
  if (!can(MallState.role, 'settings.global')) {
    throw new Error('Permission denied: only an Admin can view all workspace user accounts.');
  }
  const client = requireSupabase();
  const { data, error } = await withTimeout(
    client
      .from('profiles')
      .select('id, email, full_name, display_name, role, is_platform_admin, department, created_at, updated_at')
      .order('created_at', { ascending: true }),
    SUPABASE_TIMEOUT_MS,
    'Workspace user list'
  );
  if (error) {
    throw new Error(formatSupabaseError(error, 'loading workspace users'));
  }
  return (data || []).map((u) => ({
    ...u,
    role: normalizeRole(u.role),
    is_platform_admin: Boolean(u.is_platform_admin),
  }));
}

export async function listUsersWithMalls() {
  if (!can(MallState.role, 'settings.global')) {
    throw new Error('Permission denied: only an Admin can manage user mall assignments.');
  }
  const client = requireSupabase();
  const [users, mallsRes, invitesRes] = await Promise.all([
    listAllProfiles(),
    withTimeout(
      client
        .from('user_malls')
        .select('user_id, mall_id, role, active, created_at')
        .eq('active', true)
        .order('mall_id', { ascending: true }),
      SUPABASE_TIMEOUT_MS,
      'User mall assignments'
    ),
    withTimeout(
      client
        .from('mall_invites')
        .select('id, email, mall_id, assigned_role, status, created_at, accepted_at')
        .eq('status', 'Pending')
        .order('created_at', { ascending: false }),
      SUPABASE_TIMEOUT_MS,
      'Pending mall invites'
    ),
  ]);

  let mallAccessReady = true;
  if (mallsRes.error) {
    const code = String(mallsRes.error.code || '').toUpperCase();
    if (code === 'PGRST205' || code === '42P01') {
      mallAccessReady = false;
    } else {
      throw new Error(formatSupabaseError(mallsRes.error, 'loading mall assignments'));
    }
  }

  const mallsByUser = new Map();
  (mallsRes.data || []).forEach((row) => {
    const list = mallsByUser.get(row.user_id) || [];
    const clean = String(row.mall_id || '').trim().toUpperCase();
    if (clean && !list.includes(clean)) list.push(clean);
    mallsByUser.set(row.user_id, list);
  });

  const enrichedUsers = users.map((u) => ({
    ...u,
    malls: mallsByUser.get(u.id) || [],
  }));

  const pendingInvites = invitesRes.error ? [] : invitesRes.data || [];
  return { users: enrichedUsers, pendingInvites, mallAccessReady };
}

export async function adminAssignMall(targetUserId, mallId, role = null) {
  if (!can(MallState.role, 'settings.global')) {
    throw new Error('Permission denied: only an Admin can assign malls to users.');
  }
  const cleanMall = String(mallId || '').trim().toUpperCase();
  if (!cleanMall || cleanMall === 'ALL') {
    throw new Error('Please choose a specific mall to assign.');
  }
  const client = requireSupabase();
  const { data, error } = await withTimeout(
    client.rpc('admin_assign_user_mall', {
      p_target_user_id: targetUserId,
      p_mall_id: cleanMall,
      p_mall_role: role || null,
    }),
    SUPABASE_TIMEOUT_MS,
    'Assign user mall'
  );
  if (error) {
    throw new Error(formatSupabaseError(error, `assigning ${cleanMall}`));
  }
  if (targetUserId === MallState.user?.id) {
    const { malls } = await fetchMyAssignedMalls(MallState.user.id);
    updateState({ assignedMalls: malls, assignedMallsLoaded: true });
  }
  return data;
}

export async function adminRevokeMall(targetUserId, mallId) {
  if (!can(MallState.role, 'settings.global')) {
    throw new Error('Permission denied: only an Admin can remove user mall access.');
  }
  const cleanMall = String(mallId || '').trim().toUpperCase();
  const client = requireSupabase();
  const { data, error } = await withTimeout(
    client.rpc('admin_revoke_user_mall', {
      p_target_user_id: targetUserId,
      p_mall_id: cleanMall,
    }),
    SUPABASE_TIMEOUT_MS,
    'Remove user mall'
  );
  if (error) {
    throw new Error(formatSupabaseError(error, `removing ${cleanMall}`));
  }
  if (targetUserId === MallState.user?.id) {
    const { malls } = await fetchMyAssignedMalls(MallState.user.id);
    updateState({ assignedMalls: malls, assignedMallsLoaded: true });
  }
  return data;
}

export async function adminInviteUser({ email, mallId, role = 'Staff' }) {
  if (!can(MallState.role, 'settings.global')) {
    throw new Error('Permission denied: only an Admin can invite users.');
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanMall = String(mallId || '').trim().toUpperCase();
  const cleanRole = normalizeRole(role);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Enter a valid work email address.');
  }
  if (!cleanMall || cleanMall === 'ALL') {
    throw new Error('Select a target mall for the invite.');
  }

  const client = requireSupabase();
  const { data, error } = await withTimeout(
    client.rpc('admin_create_mall_invite', {
      p_email: cleanEmail,
      p_mall_id: cleanMall,
      p_role: cleanRole,
    }),
    SUPABASE_TIMEOUT_MS,
    'Create mall invite'
  );
  if (error) {
    throw new Error(formatSupabaseError(error, 'creating user invite'));
  }

  if (data?.existing_user_assigned) {
    return {
      ...data,
      emailSent: false,
      message: `${cleanEmail} already has an account — granted ${cleanMall} access (${cleanRole}) immediately.`,
    };
  }

  let emailSent = false;
  let warning = '';
  const ephem = createEphemeralAuthClient();
  if (ephem) {
    const redirectTo =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}/login?confirmed=1`
        : undefined;
    try {
      const { error: otpErr } = await withTimeout(
        ephem.auth.signInWithOtp({
          email: cleanEmail,
          options: {
            shouldCreateUser: true,
            emailRedirectTo: redirectTo,
            data: { invited_mall_id: cleanMall },
          },
        }),
        SUPABASE_TIMEOUT_MS,
        'Invite email dispatch'
      );
      if (!otpErr) {
        emailSent = true;
      } else {
        warning = formatSupabaseError(otpErr, 'sending invite email');
      }
    } catch (otpCatch) {
      warning = otpCatch.message || 'Could not send invite email automatically.';
    }
  }

  return {
    ...data,
    emailSent,
    warning,
    message: emailSent
      ? `Invitation email sent to ${cleanEmail} with pre-assigned ${cleanMall} (${cleanRole}) access.`
      : `Invite saved for ${cleanEmail} (${cleanMall}, ${cleanRole}). They will receive this mall automatically when they confirm signup or are added in Supabase Auth (${warning || 'email invite skipped'}).`,
  };
}

export async function adminRevokeInvite(inviteId) {
  if (!can(MallState.role, 'settings.global')) {
    throw new Error('Permission denied: only an Admin can revoke pending invites.');
  }
  const client = requireSupabase();
  const { error } = await withTimeout(
    client.from('mall_invites').update({ status: 'Revoked' }).eq('id', inviteId),
    SUPABASE_TIMEOUT_MS,
    'Revoke mall invite'
  );
  if (error) {
    throw new Error(formatSupabaseError(error, 'revoking invite'));
  }
  return true;
}

export async function adminChangeUserRole(targetUserId, newRole) {
  if (!can(MallState.role, 'settings.global')) {
    throw new Error('Permission denied: only an Admin can assign or change user roles.');
  }
  const client = requireSupabase();
  const { data, error } = await withTimeout(
    client.rpc('admin_update_user_role', {
      p_target_user_id: targetUserId,
      p_new_role: newRole,
    }),
    SUPABASE_TIMEOUT_MS,
    'Update user role'
  );
  if (error) {
    throw new Error(formatSupabaseError(error, 'updating user role'));
  }
  if (targetUserId === MallState.user?.id && data?.role) {
    updateState({
      role: normalizeRole(data.role),
      profile: MallState.profile ? { ...MallState.profile, role: normalizeRole(data.role) } : MallState.profile,
    });
  }
  return data;
}

export async function getProfile(userId = MallState.user?.id) {
  if (!userId) return null;
  const client = requireSupabase();

  const { data, error } = await withTimeout(
    client.from('profiles').select('*').eq('id', userId).maybeSingle(),
    SUPABASE_TIMEOUT_MS,
    'Profile fetch'
  );

  if (error) {
    throw new Error(formatSupabaseError(error, 'fetching your profile'));
  }
  return data || null;
}

export async function updateProfile(userId = MallState.user?.id, patch = {}) {
  if (!userId) {
    throw new Error('You must be signed in to update your profile.');
  }

  const client = requireSupabase();
  // Strip privileged / immutable fields so clients cannot self-escalate roles or platform flags.
  const {
    id: _id,
    role: _role,
    is_platform_admin: _isPlatformAdmin,
    created_at: _createdAt,
    ...safePatch
  } = patch;
  const payload = {
    ...safePatch,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await withTimeout(
    client.from('profiles').update(payload).eq('id', userId).select('*').single(),
    SUPABASE_TIMEOUT_MS,
    'Profile update'
  );

  if (error) {
    throw new Error(formatSupabaseError(error, 'updating your profile'));
  }

  updateState({ profile: data });
  return data;
}

export async function uploadAvatar(userId = MallState.user?.id, file) {
  if (!userId) {
    throw new Error('You must be signed in to upload a profile photo.');
  }
  if (!file) {
    throw new Error('No image file selected.');
  }
  if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
    throw new Error('Please upload a PNG, JPG, or WEBP image.');
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error('Profile image must be 2 MB or smaller.');
  }

  const client = requireSupabase();
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const filePath = `${userId}/avatar.${ext}`;

  const { error: uploadErr } = await withTimeout(
    client.storage.from('avatars').upload(filePath, file, {
      upsert: true,
      contentType: file.type,
    }),
    SUPABASE_TIMEOUT_MS,
    'Avatar upload'
  );

  if (uploadErr) {
    throw new Error(formatSupabaseError(uploadErr, 'uploading your profile photo'));
  }

  const { data: pubData } = client.storage.from('avatars').getPublicUrl(filePath);
  const avatarUrl = `${pubData?.publicUrl || ''}?v=${Date.now()}`;

  return updateProfile(userId, { avatar_url: avatarUrl });
}

export async function removeAvatar(userId = MallState.user?.id) {
  if (!userId) {
    throw new Error('You must be signed in to remove your profile photo.');
  }
  return updateProfile(userId, { avatar_url: null });
}
