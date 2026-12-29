const fs = require('node:fs');
const path = require('node:path');

async function scanFile(filePath) {
   if (typeof filePath !== 'string' || filePath.length === 0) {
      const error = new TypeError('filePath must be a non-empty string');
      error.code = 'ERR_INVALID_FILE_PATH';
      throw error;
   }

   const absolutePath = path.resolve(filePath);
   const metadata = await fs.promises.lstat(absolutePath);

   if (metadata.isSymbolicLink()) {
      const error = new Error(`Cannot scan symbolic link: ${absolutePath}`);
      error.code = 'ERR_SYMBOLIC_LINK';
      throw error;
   }

   if (metadata.isDirectory()) {
      const error = new Error(`Cannot scan directory as a file: ${absolutePath}`);
      error.code = 'ERR_IS_DIRECTORY';
      throw error;
   }

   if (!metadata.isFile()) {
      const error = new Error(`Unsupported filesystem object: ${absolutePath}`);
      error.code = 'ERR_UNSUPPORTED_FILE_TYPE';
      throw error;
   }

   return {
      path: absolutePath,
      name: path.basename(absolutePath),
      size: metadata.size,
      type: 'file',
      mtime: metadata.mtimeMs
   };
}

module.exports = { scanFile };
