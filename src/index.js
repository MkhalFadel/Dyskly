#!/usr/bin/env node

function main() {
   console.log('Dyskly - Intelligent Disk Analysis & Cleanup CLI');
}

if (require.main === module) {
   main();
}

module.exports = { main };
