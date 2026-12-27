const test = require('node:test');
const assert = require('node:assert/strict');
const { main } = require('../src/index');

test('prints the Dyskly application name', () => {
   const originalLog = console.log;
   const output = [];

   console.log = message => output.push(message);

   try {
      main();
   } finally {
      console.log = originalLog;
   }

   assert.deepEqual(output, [
      'Dyskly - Intelligent Disk Analysis & Cleanup CLI'
   ]);
});
