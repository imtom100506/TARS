const { test } = require("node:test");
const assert = require("node:assert/strict");
const { BoundedMap } = require("../src/boundedMap");
const { createRecentContext } = require("../src/recentContext");

test("bounded cache evicts the least recently used entry and handles updates", () => {
  const cache = new BoundedMap(2);
  cache.set("a", 1).set("b", 2);
  assert.equal(cache.get("a"), 1);
  cache.set("c", 3);
  assert.equal(cache.has("b"), false);
  cache.set("a", 4);
  assert.equal(cache.size, 2);
  assert.equal(cache.get("a"), 4);
  cache.delete("a");
  assert.equal(cache.get("a"), undefined);
  assert.throws(() => new BoundedMap(0), RangeError);
});

test("channel context retains recent messages within count and character limits", () => {
  const context = createRecentContext();
  for (let i = 0; i < 100; i++) context.add("c", i % 2 ? "a" : "b", `mensaje ${i}`);
  assert.equal(context.get("c").length, 15);
  assert.equal(context.get("c").at(-1), "mensaje 99");
  context.add("c", "a", "x".repeat(10000));
  assert.equal(context.get("c").at(-1).length, 500);
  context.clearUser("a");
  assert.ok(context.get("c").every(text => Number(text.split(" ")[1]) % 2 === 0));
  context.delete("c");
  assert.deepEqual(context.get("c"), []);
});
