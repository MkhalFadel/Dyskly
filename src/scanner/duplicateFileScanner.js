const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const PROC_FD_DIRECTORY = '/proc/self/fd';

async function scanDuplicateFiles(scanResult) {
   const result = {
      algorithm: 'sha256',
      hashes: [],
      errors: []
   };
   const filesBySize = new Map();

   collectFiles(scanResult, filesBySize);

   for (const files of filesBySize.values()) {
      if (files.length < 2) {
         continue;
      }

      for (const file of files) {
         try {
            result.hashes.push(await hashFile(file));
         } catch (error) {
            result.errors.push({
               path: file.path,
               code: error.code || 'ERR_HASH_FAILED',
               message: error.message.includes(file.path)
                  ? error.message
                  : `${file.path}: ${error.message}`,
               stage: 'hash'
            });
         }
      }
   }

   return result;
}

function collectFiles(directory, filesBySize) {
   for (const file of directory.files) {
      if (file.type !== 'file') {
         continue;
      }

      const files = filesBySize.get(file.size) || [];
      files.push(file);
      filesBySize.set(file.size, files);
   }

   for (const childDirectory of directory.directories) {
      collectFiles(childDirectory, filesBySize);
   }
}

async function hashFile(file) {
   let directoryChain;
   let fileHandle;
   let stream;
   let hashResult;
   let operationError;

   try {
      if (!path.isAbsolute(file.path)) {
         throw createFileError(`File path is not absolute: ${file.path}`, 'ERR_INVALID_FILE_PATH');
      }

      directoryChain = await openDirectoryChain(path.dirname(file.path), file.path);
      const filePath = path.join(
         getHandlePath(directoryChain.directoryHandle),
         path.basename(file.path)
      );
      const pathMetadata = await fs.promises.lstat(filePath, { bigint: true });

      if (pathMetadata.isSymbolicLink()) {
         throw createFileError(`Cannot hash symbolic link: ${file.path}`, 'ERR_SYMBOLIC_LINK');
      }
      if (!pathMetadata.isFile()) {
         throw createFileError(`Path is not a regular file: ${file.path}`, 'ERR_NOT_REGULAR_FILE');
      }
      if (pathMetadata.size !== BigInt(file.size)) {
         throw createFileError(`File changed since scanning: ${file.path}`, 'ERR_FILE_CHANGED');
      }

      fileHandle = await fs.promises.open(filePath, getFileOpenFlags(file.path));
      const openedMetadata = await fileHandle.stat({ bigint: true });
      if (!sameFileMetadata(pathMetadata, openedMetadata)) {
         throw createFileError(`File changed while opening: ${file.path}`, 'ERR_FILE_CHANGED');
      }

      const hash = createHash('sha256');
      let bytesRead = 0n;
      stream = fileHandle.createReadStream({ autoClose: false });

      for await (const chunk of stream) {
         hash.update(chunk);
         bytesRead += BigInt(chunk.length);
      }

      const finalPathMetadata = await fs.promises.lstat(filePath, { bigint: true });
      if (finalPathMetadata.isSymbolicLink()) {
         throw createFileError(`Cannot hash symbolic link: ${file.path}`, 'ERR_SYMBOLIC_LINK');
      }

      const finalMetadata = await fileHandle.stat({ bigint: true });
      if (!sameFileMetadata(openedMetadata, finalMetadata) ||
         !sameFileMetadata(openedMetadata, finalPathMetadata) ||
         bytesRead !== openedMetadata.size) {
         throw createFileError(`File changed while hashing: ${file.path}`, 'ERR_FILE_CHANGED');
      }

      await verifyDirectoryPath(path.dirname(file.path), directoryChain, file.path);
      hashResult = {
         path: file.path,
         name: file.name,
         size: file.size,
         digest: hash.digest('hex')
      };
   } catch (error) {
      operationError = error;
   }

   if (stream && !stream.destroyed) {
      try {
         stream.destroy();
      } catch (error) {
         operationError = addCleanupError(operationError, error);
      }
   }

   const handles = [
      ...(directoryChain ? directoryChain.handles : []),
      ...(fileHandle ? [fileHandle] : [])
   ];
   const closeError = await closeHandles(handles);
   if (closeError) {
      operationError = addCleanupError(operationError, closeError);
   }

   if (operationError) {
      throw operationError;
   }

   return hashResult;
}

async function openDirectoryChain(directoryPath, filePath) {
   if (!path.isAbsolute(directoryPath)) {
      throw createFileError(`Directory path is not absolute: ${directoryPath}`, 'ERR_INVALID_FILE_PATH');
   }
   if (typeof fs.constants.O_NOFOLLOW !== 'number' ||
      typeof fs.constants.O_DIRECTORY !== 'number') {
      throw createFileError(
         `Safe directory traversal is unavailable: ${filePath}`,
         'ERR_SAFE_OPEN_UNSUPPORTED'
      );
   }

   const directoryFlags = fs.constants.O_RDONLY |
      fs.constants.O_DIRECTORY |
      fs.constants.O_NOFOLLOW;
   const rootPath = path.parse(directoryPath).root;
   const components = path.relative(rootPath, directoryPath)
      .split(path.sep)
      .filter(component => component.length > 0);
   const handles = [];
   const metadata = [];

   try {
      let currentHandle = await fs.promises.open(rootPath, directoryFlags);
      handles.push(currentHandle);
      let currentMetadata = await currentHandle.stat({ bigint: true });
      if (!currentMetadata.isDirectory()) {
         throw createFileError(`Path is not a directory: ${rootPath}`, 'ERR_NOT_DIRECTORY');
      }
      await verifyHandlePath(currentHandle, currentMetadata, filePath);
      metadata.push(currentMetadata);

      for (const component of components) {
         if (component === '.' || component === '..') {
            throw createFileError(
               `Unsafe directory component in path: ${directoryPath}`,
               'ERR_INVALID_FILE_PATH'
            );
         }

         const componentPath = path.join(getHandlePath(currentHandle), component);
         const pathMetadata = await fs.promises.lstat(componentPath, { bigint: true });
         if (pathMetadata.isSymbolicLink()) {
            throw createFileError(
               `Cannot traverse symbolic-link directory: ${directoryPath}`,
               'ERR_SYMBOLIC_LINK'
            );
         }
         if (!pathMetadata.isDirectory()) {
            throw createFileError(
               `Path component is not a directory: ${directoryPath}`,
               'ERR_NOT_DIRECTORY'
            );
         }

         const nextHandle = await fs.promises.open(componentPath, directoryFlags);
         handles.push(nextHandle);
         const openedMetadata = await nextHandle.stat({ bigint: true });
         if (!sameDirectory(pathMetadata, openedMetadata)) {
            throw createFileError(
               `Directory changed while opening: ${directoryPath}`,
               'ERR_PARENT_DIRECTORY_CHANGED'
            );
         }

         currentHandle = nextHandle;
         currentMetadata = openedMetadata;
         metadata.push(currentMetadata);
      }

      return { handles, metadata, directoryHandle: currentHandle };
   } catch (error) {
      const closeError = await closeHandles(handles);
      if (closeError) {
         error.message += `; closing a directory handle also failed: ${closeError.message}`;
      }
      throw error;
   }
}

async function verifyHandlePath(handle, metadata, filePath) {
   let handlePathMetadata;
   try {
      handlePathMetadata = await fs.promises.stat(getHandlePath(handle), { bigint: true });
   } catch (error) {
      throw createFileError(
         `Safe directory traversal through ${PROC_FD_DIRECTORY} is unavailable: ${filePath}`,
         'ERR_SAFE_OPEN_UNSUPPORTED'
      );
   }

   if (!sameDirectory(metadata, handlePathMetadata)) {
      throw createFileError(
         `Safe directory traversal through ${PROC_FD_DIRECTORY} is unavailable: ${filePath}`,
         'ERR_SAFE_OPEN_UNSUPPORTED'
      );
   }
}

async function verifyDirectoryPath(directoryPath, originalChain, filePath) {
   const currentChain = await openDirectoryChain(directoryPath, filePath);

   try {
      if (currentChain.metadata.length !== originalChain.metadata.length) {
         throw createFileError(
            `Parent directory changed while hashing: ${filePath}`,
            'ERR_PARENT_DIRECTORY_CHANGED'
         );
      }

      for (let index = 0; index < currentChain.metadata.length; index += 1) {
         if (!sameDirectory(originalChain.metadata[index], currentChain.metadata[index])) {
            throw createFileError(
               `Parent directory changed while hashing: ${filePath}`,
               'ERR_PARENT_DIRECTORY_CHANGED'
            );
         }
      }
   } finally {
      const closeError = await closeHandles(currentChain.handles);
      if (closeError) {
         throw closeError;
      }
   }
}

function getHandlePath(handle) {
   return path.join(PROC_FD_DIRECTORY, String(handle.fd));
}

function getFileOpenFlags(filePath) {
   if (typeof fs.constants.O_NOFOLLOW !== 'number') {
      throw createFileError(
         `Cannot safely hash without O_NOFOLLOW support: ${filePath}`,
         'ERR_SAFE_OPEN_UNSUPPORTED'
      );
   }

   return fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW;
}

function sameDirectory(first, second) {
   return first.isDirectory() &&
      second.isDirectory() &&
      first.dev === second.dev &&
      first.ino === second.ino;
}

function sameFileMetadata(first, second) {
   return first.isFile() &&
      second.isFile() &&
      first.dev === second.dev &&
      first.ino === second.ino &&
      first.size === second.size &&
      first.mtimeNs === second.mtimeNs &&
      first.ctimeNs === second.ctimeNs;
}

async function closeHandles(handles) {
   let closeError;

   for (let index = handles.length - 1; index >= 0; index -= 1) {
      try {
         await handles[index].close();
      } catch (error) {
         closeError ||= error;
      }
   }

   return closeError;
}

function addCleanupError(operationError, cleanupError) {
   if (!operationError) {
      return cleanupError;
   }

   operationError.message += `; resource cleanup also failed: ${cleanupError.message}`;
   return operationError;
}

function createFileError(message, code) {
   const error = new Error(message);
   error.code = code;
   return error;
}

module.exports = { scanDuplicateFiles };
