const test = require('node:test');
const assert = require('node:assert/strict');
const { identifyDuplicateFiles } = require('../../../src/analyzer/rules/duplicateFileRule');

const DUPLICATE_FILE_REASON =
   'These files have matching sizes and SHA-256 content hashes; review them before taking action.';

function createResult(hashes = [], errors = []) {
   return {
      algorithm: 'sha256',
      hashes,
      errors
   };
}

function createHash(path, size, digest = 'a'.repeat(64), name = path.split('/').pop()) {
   return { path, name, size, digest };
}

test('returns no recommendations for empty hash results', () => {
   assert.deepEqual(identifyDuplicateFiles(createResult()), []);
});

test('returns no recommendations when there are no duplicate size-and-digest pairs', () => {
   assert.deepEqual(identifyDuplicateFiles(createResult([
      createHash('/data/one.txt', 10, 'a'.repeat(64)),
      createHash('/data/two.txt', 10, 'b'.repeat(64)),
      createHash('/data/three.txt', 20, 'a'.repeat(64))
   ])), []);
});

test('recommends files with matching size and digest, independent of filename', () => {
   assert.deepEqual(identifyDuplicateFiles(createResult([
      createHash('/data/z-copy.bin', 12, 'c'.repeat(64)),
      createHash('/data/a-original.txt', 12, 'c'.repeat(64))
   ])), [{
      type: 'duplicate-file',
      size: 12,
      hash: { algorithm: 'sha256', digest: 'c'.repeat(64) },
      files: [
         { path: '/data/a-original.txt', name: 'a-original.txt', size: 12 },
         { path: '/data/z-copy.bin', name: 'z-copy.bin', size: 12 }
      ],
      reason: DUPLICATE_FILE_REASON
   }]);
});

test('returns multiple groups in deterministic size and digest order', () => {
   const result = createResult([
      createHash('/data/small-b.txt', 5, 'b'.repeat(64)),
      createHash('/data/large-b.txt', 50, 'b'.repeat(64)),
      createHash('/data/large-a.txt', 50, 'a'.repeat(64)),
      createHash('/data/small-b-copy.txt', 5, 'b'.repeat(64)),
      createHash('/data/large-b-copy.txt', 50, 'b'.repeat(64)),
      createHash('/data/large-a-copy.txt', 50, 'a'.repeat(64)),
      createHash('/data/small-a.txt', 5, 'a'.repeat(64)),
      createHash('/data/small-a-copy.txt', 5, 'a'.repeat(64))
   ]);

   const recommendations = identifyDuplicateFiles(result);

   assert.deepEqual(
      recommendations.map(group => [group.size, group.hash.digest]),
      [
         [50, 'a'.repeat(64)],
         [50, 'b'.repeat(64)],
         [5, 'a'.repeat(64)],
         [5, 'b'.repeat(64)]
      ]
   );
   assert.deepEqual(recommendations[0].files.map(file => file.path), [
      '/data/large-a-copy.txt',
      '/data/large-a.txt'
   ]);
});

test('returns every file in groups larger than two', () => {
   const recommendations = identifyDuplicateFiles(createResult([
      createHash('/data/three.txt', 9),
      createHash('/data/one.txt', 9),
      createHash('/data/two.txt', 9)
   ]));

   assert.equal(recommendations.length, 1);
   assert.deepEqual(recommendations[0].files.map(file => file.path), [
      '/data/one.txt',
      '/data/three.txt',
      '/data/two.txt'
   ]);
});

test('treats hexadecimal digests without case sensitivity', () => {
   const recommendations = identifyDuplicateFiles(createResult([
      createHash('/data/lower.txt', 4, 'a'.repeat(64)),
      createHash('/data/upper.txt', 4, 'A'.repeat(64))
   ]));

   assert.equal(recommendations.length, 1);
   assert.equal(recommendations[0].hash.digest, 'a'.repeat(64));
});

test('ignores hashing errors while processing valid hashes', () => {
   const recommendations = identifyDuplicateFiles(createResult([
      createHash('/data/one.txt', 4, 'd'.repeat(64)),
      createHash('/data/two.txt', 4, 'd'.repeat(64))
   ], [{
      path: '/data/unreadable.txt',
      code: 'EACCES',
      message: 'Permission denied',
      stage: 'hash'
   }]));

   assert.equal(recommendations.length, 1);
   assert.equal(recommendations[0].files.length, 2);
});

test('does not mutate the hashing result', () => {
   const result = createResult([
      createHash('/data/z.txt', 7, 'e'.repeat(64)),
      createHash('/data/a.txt', 7, 'e'.repeat(64))
   ], [{ path: '/data/error.txt', code: 'ENOENT', message: 'Missing', stage: 'hash' }]);
   const original = structuredClone(result);

   identifyDuplicateFiles(result);

   assert.deepEqual(result, original);
});

test('returns independent recommendation objects', () => {
   const firstFile = createHash('/data/one.txt', 7, 'e'.repeat(64));
   const secondFile = createHash('/data/two.txt', 7, 'e'.repeat(64));

   const recommendations = identifyDuplicateFiles(createResult([
      firstFile,
      secondFile
   ]));

   firstFile.path = '/data/changed.txt';
   firstFile.size = 100;

   assert.equal(recommendations[0].files[0].path, '/data/one.txt');
   assert.equal(recommendations[0].files[0].size, 7);
});

test('sorts identically when the hash entry order changes', () => {
   const hashes = [
      createHash('/data/z.txt', 8, 'f'.repeat(64)),
      createHash('/data/b.txt', 8, 'f'.repeat(64)),
      createHash('/data/a.txt', 8, 'f'.repeat(64)),
      createHash('/data/other-b.txt', 8, '1'.repeat(64)),
      createHash('/data/other-a.txt', 8, '1'.repeat(64))
   ];

   assert.deepEqual(
      identifyDuplicateFiles(createResult(hashes)),
      identifyDuplicateFiles(createResult([...hashes].reverse()))
   );
});

test('rejects invalid result objects and hash arrays with a stable error code', () => {
   const invalidResults = [
      null,
      [],
      {},
      { algorithm: 'sha256', hashes: {}, errors: [] },
      { algorithm: 'sha256', hashes: [], errors: null }
   ];

   for (const result of invalidResults) {
      assert.throws(() => identifyDuplicateFiles(result), {
         code: 'ERR_INVALID_DUPLICATE_HASH_RESULT',
         name: 'TypeError'
      });
   }
});

test('rejects unsupported hashing algorithms with a stable error code', () => {
   assert.throws(() => identifyDuplicateFiles({
      algorithm: 'md5',
      hashes: [],
      errors: []
   }), {
      code: 'ERR_UNSUPPORTED_HASH_ALGORITHM',
      name: 'TypeError'
   });
});

test('rejects malformed hash entries with a stable error code', () => {
   const validHash = createHash('/data/file.txt', 1);
   const invalidEntries = [
      null,
      { ...validHash, path: '' },
      { ...validHash, name: '' },
      { ...validHash, size: -1 },
      { ...validHash, size: Number.NaN },
      { ...validHash, digest: 'not-a-digest' },
      { ...validHash, digest: 'a'.repeat(63) },
      { ...validHash, digest: 'g'.repeat(64) }
   ];

   for (const entry of invalidEntries) {
      assert.throws(() => identifyDuplicateFiles(createResult([entry])), {
         code: 'ERR_INVALID_DUPLICATE_HASH_RESULT',
         name: 'TypeError'
      });
   }
});
