/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  globals: {
    'ts-jest': {
      tsconfig: '<rootDir>/tsconfig.test.json',
    },
  },
  testTimeout: 30000,
  // The Temporal SDK's native (Rust) connection handles don't always release
  // promptly on process exit; this is a known benign quirk, not a real leak.
  forceExit: true,
};
