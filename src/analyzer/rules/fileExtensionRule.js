const path = require('node:path');

function identifyFileExtensions(scanResult) {
   const groupsByExtension = new Map();
   validateDirectory(scanResult, 'root', groupsByExtension);

   const groups = [];
   for (const [extension, group] of groupsByExtension) {
      groups.push({
         extension,
         fileCount: group.fileCount,
         totalSize: group.totalSize
      });
   }

   groups.sort(compareGroups);
   return groups;
}

function validateDirectory(directory, location, groupsByExtension) {
   if (!isRecord(directory)) {
      throw invalidScanResult(`${location} must be a directory scan object`);
   }
   if (directory.type !== 'directory') {
      throw invalidScanResult(`${location}.type must be "directory"`);
   }

   validateString(directory.path, `${location}.path`);
   validateString(directory.name, `${location}.name`);
   validateSize(directory.size, `${location}.size`);
   validateArray(directory.files, `${location}.files`);
   validateArray(directory.directories, `${location}.directories`);
   validateArray(directory.skipped, `${location}.skipped`);
   validateArray(directory.errors, `${location}.errors`);

   for (let index = 0; index < directory.files.length; index += 1) {
      const file = directory.files[index];
      const fileLocation = `${location}.files[${index}]`;

      if (!isRecord(file)) {
         throw invalidScanResult(`${fileLocation} must be a file metadata object`);
      }
      if (file.type !== 'file') {
         throw invalidScanResult(`${fileLocation}.type must be "file"`);
      }
      validateString(file.path, `${fileLocation}.path`);
      validateString(file.name, `${fileLocation}.name`);
      validateSize(file.size, `${fileLocation}.size`);

      const extension = path.extname(file.name).toLowerCase() || null;
      const group = groupsByExtension.get(extension) || {
         fileCount: 0,
         totalSize: 0
      };
      group.fileCount += 1;
      group.totalSize += file.size;
      groupsByExtension.set(extension, group);
   }

   for (let index = 0; index < directory.skipped.length; index += 1) {
      const skipped = directory.skipped[index];
      const skippedLocation = `${location}.skipped[${index}]`;

      if (!isRecord(skipped)) {
         throw invalidScanResult(`${skippedLocation} must be a skipped-entry object`);
      }
      validateString(skipped.path, `${skippedLocation}.path`);
      validateString(skipped.name, `${skippedLocation}.name`);
      validateString(skipped.type, `${skippedLocation}.type`);
      validateString(skipped.reason, `${skippedLocation}.reason`);
   }

   for (let index = 0; index < directory.errors.length; index += 1) {
      const error = directory.errors[index];
      const errorLocation = `${location}.errors[${index}]`;

      if (!isRecord(error)) {
         throw invalidScanResult(`${errorLocation} must be an error object`);
      }
      validateString(error.path, `${errorLocation}.path`);
      validateString(error.message, `${errorLocation}.message`);
      if (error.code !== undefined && typeof error.code !== 'string') {
         throw invalidScanResult(`${errorLocation}.code must be a string when provided`);
      }
   }

   for (let index = 0; index < directory.directories.length; index += 1) {
      validateDirectory(
         directory.directories[index],
         `${location}.directories[${index}]`,
         groupsByExtension
      );
   }
}

function compareGroups(first, second) {
   if (first.totalSize !== second.totalSize) {
      return first.totalSize > second.totalSize ? -1 : 1;
   }
   if (first.extension === null) {
      return second.extension === null ? 0 : 1;
   }
   if (second.extension === null) {
      return -1;
   }
   if (first.extension < second.extension) {
      return -1;
   }
   if (first.extension > second.extension) {
      return 1;
   }
   return 0;
}

function isRecord(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateString(value, location) {
   if (typeof value !== 'string' || value.length === 0) {
      throw invalidScanResult(`${location} must be a non-empty string`);
   }
}

function validateSize(value, location) {
   if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw invalidScanResult(`${location} must be a non-negative finite number`);
   }
}

function validateArray(value, location) {
   if (!Array.isArray(value)) {
      throw invalidScanResult(`${location} must be an array`);
   }
}

function invalidScanResult(message) {
   const error = new TypeError(`Invalid directory scan result: ${message}`);
   error.code = 'ERR_INVALID_SCAN_RESULT';
   return error;
}

module.exports = { identifyFileExtensions };
