const fs = require('node:fs');
const path = require('node:path');
const { scanFile } = require('./fileScanner');

async function scanDirectory(directoryPath) {
   if (typeof directoryPath !== 'string' || directoryPath.length === 0) {
      const error = new TypeError('directoryPath must be a non-empty string');
      error.code = 'ERR_INVALID_DIRECTORY_PATH';
      throw error;
   }

   const absolutePath = path.resolve(directoryPath);
   const metadata = await fs.promises.lstat(absolutePath, { bigint: true });

   if (metadata.isSymbolicLink()) {
      const error = new Error(`Cannot scan symbolic link as a directory: ${absolutePath}`);
      error.code = 'ERR_SYMBOLIC_LINK';
      throw error;
   }

   if (!metadata.isDirectory()) {
      const error = new Error(`Path is not a directory: ${absolutePath}`);
      error.code = 'ERR_NOT_DIRECTORY';
      throw error;
   }

   return scanDirectoryContents(absolutePath, true, metadata);
}

async function scanDirectoryContents(directoryPath, isRoot, metadata) {
   const result = {
      path: directoryPath,
      name: path.basename(directoryPath) || directoryPath,
      size: 0,
      type: 'directory',
      identity: createDirectoryIdentity(metadata),
      files: [],
      directories: [],
      skipped: [],
      errors: []
   };

   let entries;
   try {
      entries = await fs.promises.readdir(directoryPath);
   } catch (error) {
      if (isRoot) {
         throw error;
      }

      result.errors.push(createErrorEntry(directoryPath, error));
      return result;
   }

   for (const entry of entries) {
      const entryPath = path.join(directoryPath, entry);
      let metadata;

      try {
         metadata = await fs.promises.lstat(entryPath, { bigint: true });
      } catch (error) {
         result.errors.push(createErrorEntry(entryPath, error));
         continue;
      }

      if (metadata.isSymbolicLink()) {
         result.skipped.push({
            path: entryPath,
            name: entry,
            type: 'symlink',
            reason: 'Symbolic links are not followed'
         });
         continue;
      }

      if (metadata.isFile()) {
         try {
            const file = await scanFile(entryPath);
            result.files.push(file);
            result.size += file.size;
         } catch (error) {
            result.errors.push(createErrorEntry(entryPath, error));
         }
         continue;
      }

      if (metadata.isDirectory()) {
         const directory = await scanDirectoryContents(entryPath, false, metadata);
         result.directories.push(directory);
         result.size += directory.size;
         continue;
      }

      const type = getUnsupportedType(metadata);
      result.skipped.push({
         path: entryPath,
         name: entry,
         type,
         reason: `Unsupported filesystem object (${type})`
      });
   }

   return result;
}

function createDirectoryIdentity(metadata) {
   return {
      deviceId: metadata.dev.toString(),
      inode: metadata.ino.toString(),
      mode: metadata.mode.toString(),
      size: metadata.size.toString(),
      mtimeNs: metadata.mtimeNs.toString(),
      ctimeNs: metadata.ctimeNs.toString()
   };
}

function createErrorEntry(absolutePath, error) {
   return {
      path: absolutePath,
      ...(error.code ? { code: error.code } : {}),
      message: error.message
   };
}

function getUnsupportedType(metadata) {
   if (metadata.isSocket()) {
      return 'socket';
   }
   if (metadata.isFIFO()) {
      return 'fifo';
   }
   if (metadata.isCharacterDevice()) {
      return 'character-device';
   }
   if (metadata.isBlockDevice()) {
      return 'block-device';
   }
   return 'unknown';
}

module.exports = { scanDirectory };
