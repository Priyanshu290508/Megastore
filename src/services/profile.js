/**
 * MEGASTORE — User Profile & Avatar Storage Service (`profiles` + `avatars` bucket)
 */

import { MallState, updateState } from '../core/state.js';
import {
  formatSupabaseError,
  requireSupabase,
  SUPABASE_TIMEOUT_MS,
  withTimeout,
} from './supabaseClient.js';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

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
  // Strip privileged / immutable fields so clients cannot self-escalate roles.
  const { id: _id, role: _role, created_at: _createdAt, ...safePatch } = patch;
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
