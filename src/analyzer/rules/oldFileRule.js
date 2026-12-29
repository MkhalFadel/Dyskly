const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

function identifyOldFiles(scanResult, options = {}) {
   validateOptions(options);

   const olderThanDays = options.olderThanDays === undefined
      ? 90
      : options.olderThanDays;
   const now = options.now === undefined
      ? Date.now()
      : options.now;
   const thresholdMilliseconds = olderThanDays * MILLISECONDS_PER_DAY;
   const oldFiles = [];

   validateDirectory(scanResult, 'root', oldFiles, now, thresholdMilliseconds);
   oldFiles.sort((first, second) => {
      if (first.ageInDays !== second.ageInDays) {
         return first.ageInDays > second.ageInDays ? -1 : 1;
      }
      if (first.path < second.path) {
         return -1;
      }
      if (first.path > second.path) {
         return 1;
      }
      return 0;
   });

   return oldFiles;
}

function validateOptions(options) {
   if (!isPlainObject(options)) {
      throw invalidOptions('options must be a plain object');
   }

   const olderThanDays = options.olderThanDays === undefined
      ? 90
      : options.olderThanDays;
   if (typeof olderThanDays !== 'number' ||
      !Number.isFinite(olderThanDays) ||
      olderThanDays < 0) {
      const error = new TypeError(
         'olderThanDays must be a finite, non-negative number'
      );
      error.code = 'ERR_INVALID_OLD_FILE_THRESHOLD';
      throw error;
   }

   if (options.now !== undefined &&
      (typeof options.now !== 'number' ||
         !Number.isFinite(options.now) ||
         options.now < 0)) {
      const error = new TypeError(
         'now must be a finite, non-negative timestamp'
      );
      error.code = 'ERR_INVALID_OLD_FILE_REFERENCE_TIME';
      throw error;
   }
}

function validateDirectory(directory, location, oldFiles, now, thresholdMilliseconds) {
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
      validateModificationTime(file.mtime, `${fileLocation}.mtime`);

      const ageMilliseconds = now - file.mtime;
      if (ageMilliseconds >= thresholdMilliseconds && file.mtime <= now) {
         oldFiles.push({
            path: file.path,
            name: file.name,
            size: file.size,
            modifiedAt: new Date(file.mtime).toISOString(),
            ageInDays: ageMilliseconds / MILLISECONDS_PER_DAY
         });
      }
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
         oldFiles,
         now,
         thresholdMilliseconds
      );
   }
}

function validateModificationTime(value, location) {
   if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw invalidScanResult(`${location} must be a finite, non-negative timestamp`);
   }

   const date = new Date(value);
   if (!Number.isFinite(date.getTime())) {
      throw invalidScanResult(`${location} must be a finite, non-negative timestamp`);
   }
}

function isPlainObject(value) {
   if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
   }
   const prototype = Object.getPrototypeOf(value);
   return prototype === Object.prototype || prototype === null;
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

function invalidOptions(message) {
   const error = new TypeError(message);
   error.code = 'ERR_INVALID_OLD_FILE_OPTIONS';
   return error;
}

function invalidScanResult(message) {
   const error = new TypeError(`Invalid directory scan result: ${message}`);
   error.code = 'ERR_INVALID_SCAN_RESULT';
   return error;
}

module.exports = { identifyOldFiles };
