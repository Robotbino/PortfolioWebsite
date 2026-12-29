/**
 * Karma runs headless by default here.
 *
 * The builder's default browser is headed `Chrome`, which needs a display and
 * so cannot run in CI or in a container. With this config the suite runs
 * anywhere a Chromium binary exists, and CHROME_BIN points it at Edge or
 * another build when Chrome itself is absent.
 *
 * --no-sandbox is required inside the usual CI containers and is harmless
 * locally; the pages under test are this project's own specs.
 */
module.exports = function (config) {
  config.set({
    frameworks: ['jasmine', '@angular-devkit/build-angular'],
    plugins: [
      require('karma-jasmine'),
      require('karma-chrome-launcher'),
      require('karma-jasmine-html-reporter'),
      require('karma-coverage'),
      require('@angular-devkit/build-angular/plugins/karma'),
    ],
    reporters: ['progress', 'kjhtml'],
    browsers: ['ChromeHeadlessCI'],
    customLaunchers: {
      ChromeHeadlessCI: {
        base: 'ChromeHeadless',
        flags: ['--no-sandbox', '--disable-gpu'],
      },
    },
    restartOnFileChange: true,
  });
};
