const { identifyLargeFiles } = require('./rules/largeFileRule');
const { identifyDuplicateFiles } = require('./rules/duplicateFileRule');
const { identifyLargestDirectories } = require('./rules/largeDirectoryRule');
const { identifyEmptyDirectories } = require('./rules/emptyDirectoryRule');
const { identifyFileExtensions } = require('./rules/fileExtensionRule');
const { identifyOldFiles } = require('./rules/oldFileRule');

function analyzeDiskUsage(scanResult, options = {}) {
   if (!isRecord(options)) {
      const error = new TypeError('Analyzer options must be an object');
      error.code = 'ERR_INVALID_ANALYZER_OPTIONS';
      throw error;
   }

   const summary = {
      fileCount: 0,
      directoryCount: 0,
      skippedCount: 0,
      errorCount: 0,
      files: []
   };

   visitDirectory(scanResult, 'root', summary);
   summary.files.sort((first, second) => {
      if (first.size !== second.size) {
         return first.size > second.size ? -1 : 1;
      }
      if (first.path < second.path) {
         return -1;
      }
      if (first.path > second.path) {
         return 1;
      }
      return 0;
   });

   const largeFileRecommendations = identifyLargeFiles(scanResult, options.largeFileThreshold);
   const hasDuplicateHashResult = Object.hasOwn(options, 'duplicateHashResult');
   const duplicateFileRecommendations = hasDuplicateHashResult
      ? identifyDuplicateFiles(options.duplicateHashResult)
      : [];
   const duplicateHashErrors = hasDuplicateHashResult
      ? options.duplicateHashResult.errors.length
      : 0;
   const oldFileThreshold = options.oldFileThreshold === undefined
      ? 90
      : options.oldFileThreshold;
   if (typeof oldFileThreshold !== 'number' ||
      !Number.isFinite(oldFileThreshold) ||
      oldFileThreshold < 0) {
      const error = new TypeError(
         'oldFileThreshold must be a finite, non-negative number'
      );
      error.code = 'ERR_INVALID_OLD_FILE_THRESHOLD';
      throw error;
   }

   return {
      totalSize: scanResult.size,
      fileCount: summary.fileCount,
      directoryCount: summary.directoryCount,
      skippedCount: summary.skippedCount,
      errorCount: summary.errorCount,
      duplicateHashErrors,
      largestFiles: summary.files.slice(0, 5),
      largestDirectories: identifyLargestDirectories(scanResult),
      emptyDirectories: identifyEmptyDirectories(scanResult),
      fileExtensions: identifyFileExtensions(scanResult),
      oldFiles: identifyOldFiles(scanResult, {
         olderThanDays: oldFileThreshold,
         ...(options.now === undefined ? {} : { now: options.now })
      }),
      recommendations: [
         ...largeFileRecommendations,
         ...duplicateFileRecommendations
      ]
   };
}

function visitDirectory(directory, location, summary) {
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

   summary.directoryCount += 1;
   summary.skippedCount += directory.skipped.length;
   summary.errorCount += directory.errors.length;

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

      summary.fileCount += 1;
      summary.files.push({
         path: file.path,
         name: file.name,
         size: file.size
      });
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
      visitDirectory(
         directory.directories[index],
         `${location}.directories[${index}]`,
         summary
      );
   }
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

module.exports = { analyzeDiskUsage };
