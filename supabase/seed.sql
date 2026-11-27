-- Optional baseline storage node placeholders (no hardcoded events or secrets).
-- Replace project_identifier and bucket_or_folder_id via Admin > Storage Management
-- after configuring STORAGE_NODE_A_DRIVE_REFRESH_TOKEN / _FOLDER_ID secrets.

INSERT INTO public.storage_nodes (
  node_key,
  provider_type,
  node_name,
  project_identifier,
  bucket_or_folder_id,
  status,
  priority,
  capacity_limit_bytes,
  used_storage_bytes,
  is_active
) VALUES
  (
    'node_a',
    'google_drive',
    'Google Drive Node A (Primary)',
    'storage-node-a-gmail',
    'CONFIGURE_NODE_A_FOLDER_ID',
    'standby',
    1,
    16106127360,
    0,
    false
  ),
  (
    'node_b',
    'google_drive',
    'Google Drive Node B (Standby)',
    'storage-node-b-gmail',
    'CONFIGURE_NODE_B_FOLDER_ID',
    'standby',
    2,
    16106127360,
    0,
    false
  )
ON CONFLICT (node_key) DO NOTHING;

