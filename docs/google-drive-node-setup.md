# Google Drive Storage Node Provisioning Guide (Dedicated Gmail)

Because standard GCP Service Accounts have 0 GB Drive quota on `@gmail.com` accounts, each Google Drive Storage Node uses a dedicated Gmail account authorized once via an OAuth 2.0 Refresh Token.

## Step 1: Google Cloud Project Setup
1. Open Google Cloud Console and enable **Google Drive API**.
2. Configure **OAuth Consent Screen**:
   - User Type: **External**.
   - **Important:** Click **Publish App** so status is **In Production** (prevents refresh tokens from expiring every 7 days). You do not need Google verification just to authorize your own storage Gmail accounts.
3. Create an **OAuth 2.0 Client ID** (Web Application) and temporarily add `https://developers.google.com/oauthplayground` as an Authorised Redirect URI.

## Step 2: Provision Storage Node A (and Standby Node B)
1. Create a dedicated Gmail account (e.g., `kriti.storage.nodea@gmail.com`).
2. Create a root folder in its Google Drive (e.g., `KRITI_Platform_Storage`) and copy the Folder ID from the URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`).
3. Open `https://developers.google.com/oauthplayground`, click the gear icon -> **Use your own OAuth credentials** (enter your Client ID & Secret).
4. In **Step 1 (Select & authorize APIs)**, enter custom scope `https://www.googleapis.com/auth/drive` *(required for folder management, full quota lookup via `about.get`, and syncing Admin/Team Head view-only folder permissions)*.
5. Authorize while signed into `kriti.storage.nodea@gmail.com`, exchange authorization code for tokens, and copy the **Refresh Token**.

## Step 3: Set Secrets, Activate & Sync Permissions
1. Set `STORAGE_NODE_A_DRIVE_REFRESH_TOKEN` and `STORAGE_NODE_A_DRIVE_FOLDER_ID` in Supabase Edge Function secrets.
2. Sign in to the platform as Administrator -> **Admin > Storage Nodes**.
3. Update Node A's Folder ID if needed and click **Activate** (verifies health & usage live and automatically grants view-only Root Folder access to active Admins).
4. Use **Sync Folder Access** in **Admin > Storage Nodes** whenever needed to sync view-only permissions across Drive folders (Admins receive Root Folder view-only access; Team Heads receive view-only access strictly to their assigned event subfolders). Role updates and new uploads also trigger permission sync automatically.
5. Repeat for Node B (`STORAGE_NODE_B_DRIVE_REFRESH_TOKEN`, `STORAGE_NODE_B_DRIVE_FOLDER_ID`) whenever additional capacity is needed. Existing files stay on Node A seamlessly.

