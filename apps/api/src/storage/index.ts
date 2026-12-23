// Storage HTTP surface: controllers + dependency tokens. The composition root provides `STORAGE_DEPS` /
// `STORAGE_PLATFORM_DEPS`, lists `STORAGE_CONTROLLERS` in the Nest module and calls `registerStorageContentParser`.
import { StoragePlatformController } from './storage-platform.controller.js';
import { StorageController } from './storage.controller.js';

export { STORAGE_DEPS, STORAGE_PLATFORM_DEPS } from './storage-token.js';
export { registerStorageContentParser } from './storage.controller.js';
export type { StorageApiDeps, StoragePlatformDeps } from './storage-deps.js';
export {
  ContentUploadService,
  StorageProviderAdminService,
  buildStorageServices,
  createObjectAccessAuthorizer,
  lookupPurpose,
  readExactly,
  type ApiStorageDeps,
  type ApiStorageServices,
  type PermissionChecker,
  type PurposeFacts,
  type StorageProviderAdminDeps,
  type StorageProviderDto,
} from './storage-services.js';
export const STORAGE_CONTROLLERS = [StorageController, StoragePlatformController] as const;
