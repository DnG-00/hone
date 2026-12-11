// The parts of the File System Access API (Chrome, Edge) that the web build
// uses and TypeScript's DOM lib leaves out. Optional: other browsers lack them.

type FsPermissionMode = 'read' | 'readwrite';

interface FileSystemHandle {
  queryPermission?(desc?: { mode?: FsPermissionMode }): Promise<PermissionState>;
  requestPermission?(desc?: { mode?: FsPermissionMode }): Promise<PermissionState>;
}

interface FileSystemDirectoryHandle {
  values(): AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle>;
}

interface Window {
  showDirectoryPicker?(options?: {
    id?: string;
    mode?: FsPermissionMode;
    startIn?: FileSystemHandle | 'desktop' | 'documents' | 'downloads';
  }): Promise<FileSystemDirectoryHandle>;
}
