/** Unit tests only — domain/application/infrastructure layers with fakes, no real network/Twilio/Deepgram/ElevenLabs. Mirrors apps/voice-orchestrator/jest.config.js. */
module.exports = {
  moduleFileExtensions: ["js", "json", "ts"],
  rootDir: "src",
  testRegex: ".*\\.spec\\.ts$",
  transform: {
    "^.+\\.ts$": "ts-jest",
    // path-to-regexp@9 (required by @fastify/middie inside
    // @nestjs/platform-fastify 11) ships as ESM only. Node 22 loads it via
    // require(esm) at runtime, but Jest's CommonJS module runtime cannot, so
    // that one package is transpiled to CommonJS for tests.
    "/path-to-regexp/dist/.+\\.js$": [
      "ts-jest",
      { tsconfig: { allowJs: true, isolatedModules: true } },
    ],
  },
  transformIgnorePatterns: ["/node_modules/(?!\\.pnpm/path-to-regexp@|path-to-regexp/)"],
  collectCoverageFrom: ["**/*.(t|j)s"],
  coverageDirectory: "../coverage",
  testEnvironment: "node",
};
