# Flatbush

A really fast **static spatial index** for 2D points and rectangles in JavaScript.

An efficient implementation of the [packed Hilbert R-tree](https://en.wikipedia.org/wiki/Hilbert_R-tree#Packed_Hilbert_R-trees) algorithm. Enables fast spatial queries on a very large number of objects (e.g. millions), which is very useful in maps, data visualizations and computational geometry algorithms. Similar to [RBush](https://github.com/mourner/rbush), with the following key differences:

- **Static**: you can't add/remove items after initial indexing.
- **Faster** indexing and search, with much lower **memory** footprint.
- Index is stored as a single **array buffer** (to [transfer](https://developer.mozilla.org/en-US/docs/Glossary/Transferable_objects) between threads or save as a compact binary file).

Supports geographic locations with the [geoflatbush](https://github.com/mourner/geoflatbush) extension. See also: [KDBush](https://github.com/mourner/kdbush), a similar library for points.

[![Build Status](https://github.com/mourner/flatbush/actions/workflows/node.yml/badge.svg)](https://github.com/mourner/flatbush/actions) [![minzipped size](https://img.shields.io/bundlejs/size/flatbush?label=min%2Bgzip)](https://esm.run/flatbush) [![Simply Awesome](https://img.shields.io/badge/simply-awesome-brightgreen.svg)](https://github.com/mourner/projects)

## Usage

```js
// initialize Flatbush for 1000 items
const index = new Flatbush(1000);

// fill it with 1000 rectangles
for (const p of items) {
    index.add(p.minX, p.minY, p.maxX, p.maxY);
}

// perform the indexing
index.finish();

// make a bounding box query
const found = index.search(minX, minY, maxX, maxY).map((i) => items[i]);

// make a k-nearest-neighbors query
const neighborIds = index.neighbors(x, y, 5);

// instantly transfer the index from a worker to the main thread
postMessage(index.data, [index.data]);

// reconstruct the index from a raw array buffer on the other side
const index2 = Flatbush.from(e.data);
```

## Install

Install with NPM: `npm install flatbush`, then import as a module:

```js
import Flatbush from 'flatbush';
```

Or use as a module directly in the browser with [jsDelivr](https://www.jsdelivr.com/esm):

```html
<script type="module">
    import Flatbush from 'https://cdn.jsdelivr.net/npm/flatbush/+esm';
</script>
```

Alternatively, there's a browser bundle with a `Flatbush` global variable:

```html
<script src="https://cdn.jsdelivr.net/npm/flatbush"></script>
```

## API

#### `new Flatbush(numItems[, nodeSize, ArrayType, ArrayBufferType])`

Creates a Flatbush index that will hold a given number of items (`numItems`).
It can be `0`, in which case all queries return empty results. Additionally accepts:

- `nodeSize`: size of the tree node (`16` by default). Affects query performance, with the best value depending on the data and query patterns, so experiment for your use case. It has little effect on indexing speed.
- `ArrayType`: the array type used for coordinates storage (`Float64Array` by default);
other types may be faster in certain cases (e.g. `Int32Array` when your data is integer).
- `ArrayBufferType`: the array buffer type used to store data (`ArrayBuffer` by default);
you may prefer `SharedArrayBuffer` if you want to share the index between threads (multiple `Worker`, `SharedWorker` or `ServiceWorker`).

#### `index.add(minX, minY[, maxX, maxY])`

Adds a given rectangle to the index. Returns a zero-based, incremental number that represents the newly added rectangle.
If not provided, `maxX` and `maxY` default to `minX` and `minY` (essentially adding a point).

#### `index.trim()`

Shrinks the index to the number of rectangles actually added, if fewer than `numItems`.
Useful when you only know an upper bound on the number of items upfront, including when no items qualify.
Allocates a new, smaller buffer and copies the data over, so prefer an exact `numItems` when possible.
Must be called before `index.finish()`.

#### `index.finish()`

Performs indexing of the added rectangles.
Their number must match the one provided when creating a `Flatbush` object (or call [`index.trim()`](#indextrim) first if you added fewer).
Throws if any stored coordinate is `NaN`. Integer arrays convert `NaN` to zero when you call `add()`.

#### `index.search(minX, minY, maxX, maxY[, filterFn])`

Returns an array of indices of items intersecting or touching a given bounding box, in no particular order. Item indices refer to the value returned by [`index.add()`](#indexaddminx-miny-maxx-maxy).

```js
const ids = index.search(10, 10, 20, 20);
```

If given a `filterFn`, calls it on every found item (passing the item's index & bounding box coordinates)
and only includes it if the function returned a truthy value.

```js
const ids = index.search(10, 10, 20, 20, (i) => items[i].foo === 'bar');
```

Alternatively, instead of using the array of indices returned by `search`, you can handle the results in the function:

```js
index.search(10, 10, 20, 20, (i, x0, y0, x1, y1) => {
    console.log(`Item found: ${items[i]}, bbox: ${x0} ${y0} ${x1} ${y1}`);
})
```

#### `index.collides(minX, minY, maxX, maxY[, filterFn])`

Returns `true` if any item intersects or touches a given bounding box (and passes `filterFn` if given),
stopping at the first match. Much faster than `search(...).length > 0` when there are many potential hits.

```js
const blocked = index.collides(10, 10, 20, 20, (i) => intersectsExactly(items[i], shape));
```

#### `index.neighbors(x, y[, maxResults, maxDistance, filterFn])`

Returns an array of item indices in order of distance from the given `x, y`
(known as K nearest neighbors, or KNN). Item indices refer to the value returned by [`index.add()`](#indexaddminx-miny-maxx-maxy).

```js
const ids = index.neighbors(10, 10, 5); // returns 5 ids
```

`maxResults` and `maxDistance` are `Infinity` by default.

If given a `filterFn`, calls it on items that potentially belong to the results (passing the item's index)
and only includes an item if the function returned a truthy value.
Unlike `search`, it shouldn't be used for handling results.

#### `Flatbush.from(data[, byteOffset])`

Recreates a Flatbush index from raw `ArrayBuffer` or `SharedArrayBuffer` data
(that's exposed as `index.data` on a previously indexed Flatbush instance).
If the index starts inside a larger buffer, pass its offset in bytes as `byteOffset` (a multiple of 8).

### Properties

- `data`: array buffer that holds the index.
- `minX`, `minY`, `maxX`, `maxY`: bounding box of the stored coordinates after `finish()`, including any rounding by `ArrayType`.
An empty index has `Infinity`, `Infinity`, `-Infinity`, `-Infinity`.
- `numItems`: number of stored items.
- `nodeSize`: maximum number of children per tree node.
- `ArrayType`: array type used for internal coordinates storage.
- `IndexArrayType`: array type used for internal item indices storage.

## Performance

Best of 10 runs of `node bench.js` on a MacBook Pro (M1 Pro, Node v26).
The indexing benchmarks split the same million rectangles into batches of different sizes.
All queries use the single million-item index.

bench | flatbush
--- | ---
index 1,000,000 rectangles | 34ms
index 1,000 batches of 1,000 rectangles | 28ms
index 62,500 batches of 16 rectangles | 26ms
100 searches 10% area | 42ms
1000 searches 1% area | 60ms
10000 searches 0.1% area | 135ms
10000 searches 0.01% area | 52ms
10000 searches 0.001% area | 28ms
10000 collides 0.1% area | 17ms
10000 searches of 1 neighbor | 19ms
10000 searches of 100 neighbors | 137ms
1 search of 1,000,000 neighbors | 90ms

## Ports

- [chusitoo/flatbush](https://github.com/chusitoo/flatbush) (C++ port)
- [jbuckmccready/static_aabb2d_index](https://github.com/jbuckmccready/static_aabb2d_index) (Rust port)
- [jbuckmccready/Flatbush](https://github.com/jbuckmccready/Flatbush) (C# port)
- [bmharper/flatbush-python](https://github.com/bmharper/flatbush-python) (Python port)
- [FlatGeobuf](https://github.com/flatgeobuf/flatgeobuf) (a geospatial format inspired by Flatbush)
- [IMQS/flatbush](https://github.com/IMQS/flatbush) (C++ port, no longer maintained)
- [msfstef/flatbush-dart](https://github.com/msfstef/flatbush-dart) (Dart port)
- [kylebarron/geo-index](https://github.com/kylebarron/geo-index) (Rust port and Python bindings, with ABI compatibility to this library)
- [kylebarron/literate-flatbush](https://github.com/kylebarron/literate-flatbush) (["literate"](https://en.wikipedia.org/wiki/Literate_programming) JS port that documents the internal algorithm)
- [varalla/moonbit-flatbush](https://github.com/varalla/moonbit-flatbush) (MoonBit port)
