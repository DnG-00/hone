// Minimal typings for the parts of the File System Access API we use
// that are not (yet) in TypeScript's DOM lib.

type FsPermissionMode = 'read' | 'readwrite';

interface FileSystemHandle {
  queryPermission(desc?: { mode?: FsPermissionMode }): Promise<PermissionState>;
  requestPermission(desc?: { mode?: FsPermissionMode }): Promise<PermissionState>;
}

interface FileSystemDirectoryHandle {
  values(): AsyncIterableIterator<FileSystemHandle>;
}

interface Window {
  showDirectoryPicker(options?: {
    id?: string;
    mode?: FsPermissionMode;
    startIn?: FileSystemHandle | 'desktop' | 'documents' | 'downloads';
  }): Promise<FileSystemDirectoryHandle>;
}
