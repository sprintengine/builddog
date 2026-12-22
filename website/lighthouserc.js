// Lighthouse CI for the site: `npm run perf` here, and the Website performance
// workflow on every pull request that touches website/.
//
// It serves public/ itself and loads each page three times, on Lighthouse's
// default phone profile with a slowed CPU and network, and judges the middle
// run. On a computer with a graphics card, today's homepage scores 86 to
// 92 there, with under 200 ms of blocking time and no layout shift. The limits sit
// outside those numbers, because a run on a shared CI machine moves a few
// points from one run to the next. CI has no graphics card, so there the pages
// show their paintings without the live scenes (public/paint.js).
//
// A layout shift or blocking time over the limit fails the check: both are
// things that a change to the page causes, and both are felt by a visitor. The
// overall score and the largest paint only warn, because they move most with
// the machine that the check runs on.
module.exports = {
  ci: {
    collect: {
      staticDistDir: './public',
      numberOfRuns: 3,
      settings: {
        chromeFlags: '--headless=new --no-sandbox',
      },
    },
    assert: {
      aggregationMethod: 'median-run',
      assertions: {
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
        'total-blocking-time': ['error', { maxNumericValue: 300 }],
        'categories:performance': ['warn', { minScore: 0.85 }],
        'largest-contentful-paint': ['warn', { maxNumericValue: 4000 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci/reports',
    },
  },
}
