const { test } = require("node:test");
const assert = require("node:assert/strict");
const { BoundedMap } = require("../src/storage/boundedMap");
const { createRecentContext } = require("../src/ai/recentContext");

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

test("channel context can omit the message that triggered the request, and only that one", () => {
  const context = createRecentContext();
  context.add("c", "a", "a: hola", "m1");
  context.add("c", "b", "b: !tars qué tal", "m2");
  context.add("c", "a", "a: sin id");
  assert.deepEqual(context.get("c", { excludeMessageId: "m2" }), ["a: hola", "a: sin id"]);
  assert.deepEqual(context.get("c", { excludeMessageId: undefined }), ["a: hola", "b: !tars qué tal", "a: sin id"],
    "Sin ID de mensaje (comandos slash) no se omite nada");
});
