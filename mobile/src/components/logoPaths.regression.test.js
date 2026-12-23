/* global __dirname */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

// The phone draws the logo from its own copy of the brand kit's paths. This
// reads the kit, so a logo that changes there fails here until the copy does.

const kit = path.resolve(__dirname, "../../../resources/brand/kit");
const logo = require(path.resolve(__dirname, "../../.mobile-test-build/mobile/src/components/logoPaths.js"));

for (const ground of ["dark", "light"]) {
  test(`the phone's logo is the brand kit's, on a ${ground} ground`, () => {
    const svg = readFileSync(path.join(kit, `lockup-color-on-${ground}.svg`), "utf8");
    const { left, top, width, height } = logo.LOGO_VIEW_BOX;
    assert.equal(svg.match(/viewBox="([^"]+)"/u)[1], `${left} ${top} ${width} ${height}`);

    const [dog, eyes, name, ...rest] = [...svg.matchAll(/<path ([^>]+)\/>/gu)].map(([, attributes]) =>
      Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/gu)].map(([, key, value]) => [key, value])),
    );
    assert.deepEqual(rest, []);
    assert.deepEqual(dog, { fill: logo.LOGO_DOG, d: logo.LOGO_DOG_PATH });
    assert.deepEqual(eyes, { fill: logo.LOGO_EYES, d: logo.LOGO_EYES_PATH });
    // The name takes the theme's ink on the phone, so its fill is not compared.
    assert.equal(name.d, logo.LOGO_NAME_PATH);
    assert.equal(name["fill-rule"], "evenodd");
    assert.equal(name.transform, `translate(${logo.LOGO_NAME_AT.x} ${logo.LOGO_NAME_AT.y})`);
  });
}
