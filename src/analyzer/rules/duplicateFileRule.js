const DUPLICATE_FILE_REASON =
   'These files have matching sizes and SHA-256 content hashes; review them before taking action.';

function identifyDuplicateFiles(duplicateHashResult) {
   validateDuplicateHashResult(duplicateHashResult);

   const groupsBySize = new Map();

   for (let index = 0; index < duplicateHashResult.hashes.length; index += 1) {
      const file = duplicateHashResult.hashes[index];
      validateHashEntry(file, index);

      const digest = file.digest.toLowerCase();
      let groupsByDigest = groupsBySize.get(file.size);
      if (!groupsByDigest) {
         groupsByDigest = new Map();
         groupsBySize.set(file.size, groupsByDigest);
      }

      const files = groupsByDigest.get(digest) || [];
      files.push(file);
      groupsByDigest.set(digest, files);
   }

   const recommendations = [];
   for (const [size, groupsByDigest] of groupsBySize) {
      for (const [digest, files] of groupsByDigest) {
         if (files.length < 2) {
            continue;
         }

         files.sort(compareFiles);
         recommendations.push({
            type: 'duplicate-file',
            size,
            hash: {
               algorithm: 'sha256',
               digest
            },
            files: files.map(file => ({
               path: file.path,
               name: file.name,
               size: file.size
            })),
            reason: DUPLICATE_FILE_REASON
         });
      }
   }

   recommendations.sort((first, second) => {
      if (first.size !== second.size) {
         return first.size > second.size ? -1 : 1;
      }
      if (first.hash.digest < second.hash.digest) {
         return -1;
      }
      if (first.hash.digest > second.hash.digest) {
         return 1;
      }
      return 0;
   });

   return recommendations;
}

function validateDuplicateHashResult(result) {
   if (!isRecord(result)) {
      throw invalidDuplicateHashResult('result must be an object');
   }
   if (typeof result.algorithm !== 'string') {
      throw invalidDuplicateHashResult('algorithm must be a string');
   }
   if (result.algorithm !== 'sha256') {
      const error = new TypeError(`Unsupported duplicate hashing algorithm: ${result.algorithm}`);
      error.code = 'ERR_UNSUPPORTED_HASH_ALGORITHM';
      throw error;
   }
   if (!Array.isArray(result.hashes)) {
      throw invalidDuplicateHashResult('hashes must be an array');
   }
   if (!Array.isArray(result.errors)) {
      throw invalidDuplicateHashResult('errors must be an array');
   }
}

function validateHashEntry(file, index) {
   const location = `hashes[${index}]`;

   if (!isRecord(file)) {
      throw invalidDuplicateHashResult(`${location} must be an object`);
   }
   validateNonEmptyString(file.path, `${location}.path`);
   validateNonEmptyString(file.name, `${location}.name`);
   if (typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size < 0) {
      throw invalidDuplicateHashResult(`${location}.size must be a non-negative finite number`);
   }
   if (typeof file.digest !== 'string' || !/^[a-f\d]{64}$/i.test(file.digest)) {
      throw invalidDuplicateHashResult(`${location}.digest must be a 64-character hexadecimal SHA-256 digest`);
   }
}

function compareFiles(first, second) {
   if (first.path < second.path) {
      return -1;
   }
   if (first.path > second.path) {
      return 1;
   }
   if (first.name < second.name) {
      return -1;
   }
   if (first.name > second.name) {
      return 1;
   }
   return 0;
}

function validateNonEmptyString(value, location) {
   if (typeof value !== 'string' || value.length === 0) {
      throw invalidDuplicateHashResult(`${location} must be a non-empty string`);
   }
}

function isRecord(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidDuplicateHashResult(message) {
   const error = new TypeError(`Invalid duplicate hash result: ${message}`);
   error.code = 'ERR_INVALID_DUPLICATE_HASH_RESULT';
   return error;
}

module.exports = { identifyDuplicateFiles };
