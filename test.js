import Flatbush from './index.js';
import test from 'node:test';
import assert from 'node:assert/strict';

test('round-trips clamped node sizes', () => {
    for (const nodeSize of [16, 2, 65535, 65536, 65537, -1, 0, 1]) {
        const index = new Flatbush(3, nodeSize);
        index.add(10, 0);
        index.add(100, 0);
        index.add(0, 0);
        index.finish();

        const restored = Flatbush.from(index.data);
        assert.equal(restored.nodeSize, index.nodeSize);
        assert.deepEqual(restored.search(0, 0, 0, 0), index.search(0, 0, 0, 0));
        assert.deepEqual(restored.search(-1, -1, 101, 1).sort(), [0, 1, 2]);
        assert.deepEqual(restored.neighbors(0, 0, 1), [2]);
    }
});

const data = [
    8, 62, 11, 66, 57, 17, 57, 19, 76, 26, 79, 29, 36, 56, 38, 56, 92, 77, 96, 80, 87, 70, 90, 74,
    43, 41, 47, 43, 0, 58, 2, 62, 76, 86, 80, 89, 27, 13, 27, 15, 71, 63, 75, 67, 25, 2, 27, 2, 87,
    6, 88, 6, 22, 90, 23, 93, 22, 89, 22, 93, 57, 11, 61, 13, 61, 55, 63, 56, 17, 85, 21, 87, 33,
    43, 37, 43, 6, 1, 7, 3, 80, 87, 80, 87, 23, 50, 26, 52, 58, 89, 58, 89, 12, 30, 15, 34, 32, 58,
    36, 61, 41, 84, 44, 87, 44, 18, 44, 19, 13, 63, 15, 67, 52, 70, 54, 74, 57, 59, 58, 59, 17, 90,
    20, 92, 48, 53, 52, 56, 92, 68, 92, 72, 26, 52, 30, 52, 56, 23, 57, 26, 88, 48, 88, 48, 66, 13,
    67, 15, 7, 82, 8, 86, 46, 68, 50, 68, 37, 33, 38, 36, 6, 15, 8, 18, 85, 36, 89, 38, 82, 45, 84,
    48, 12, 2, 16, 3, 26, 15, 26, 16, 55, 23, 59, 26, 76, 37, 79, 39, 86, 74, 90, 77, 16, 75, 18,
    78, 44, 18, 45, 21, 52, 67, 54, 71, 59, 78, 62, 78, 24, 5, 24, 8, 64, 80, 64, 83, 66, 55, 70,
    55, 0, 17, 2, 19, 15, 71, 18, 74, 87, 57, 87, 59, 6, 34, 7, 37, 34, 30, 37, 32, 51, 19, 53, 19,
    72, 51, 73, 55, 29, 45, 30, 45, 94, 94, 96, 95, 7, 22, 11, 24, 86, 45, 87, 48, 33, 62, 34, 65,
    18, 10, 21, 14, 64, 66, 67, 67, 64, 25, 65, 28, 27, 4, 31, 6, 84, 4, 85, 5, 48, 80, 50, 81, 1,
    61, 3, 61, 71, 89, 74, 92, 40, 42, 43, 43, 27, 64, 28, 66, 46, 26, 50, 26, 53, 83, 57, 87, 14,
    75, 15, 79, 31, 45, 34, 45, 89, 84, 92, 88, 84, 51, 85, 53, 67, 87, 67, 89, 39, 26, 43, 27, 47,
    61, 47, 63, 23, 49, 25, 53, 12, 3, 14, 5, 16, 50, 19, 53, 63, 80, 64, 84, 22, 63, 22, 64, 26,
    66, 29, 66, 2, 15, 3, 15, 74, 77, 77, 79, 64, 11, 68, 11, 38, 4, 39, 8, 83, 73, 87, 77, 85, 52,
    89, 56, 74, 60, 76, 63, 62, 66, 65, 67
];

function createIndex() {
    const index = new Flatbush(data.length / 4);

    for (let i = 0; i < data.length; i += 4) {
        index.add(data[i], data[i + 1], data[i + 2], data[i + 3]);
    }
    index.finish();

    return index;
}

function createSmallIndex(numItems, nodeSize) {
    const index = new Flatbush(numItems, nodeSize);
    for (let i = 0; i < 4 * numItems; i += 4) {
        index.add(data[i], data[i + 1], data[i + 2], data[i + 3]);
    }
    index.finish();
    return index;
}

function createIndexSharedArrayBuffer() {
    const index = new Flatbush(data.length / 4, 16, Float64Array, SharedArrayBuffer);

    for (let i = 0; i < data.length; i += 4) {
        index.add(data[i], data[i + 1], data[i + 2], data[i + 3]);
    }
    index.finish();
    return index;
}

function compare(a, b) { return a - b; }

test('indexes a bunch of rectangles', () => {
    const index = createIndex();

    const len = index._boxes.length;
    assert.equal(index._boxes.length + index._indices.length, 540);
    assert.deepEqual([...index._boxes.subarray(len - 4, len)], [0, 1, 96, 95]);
    assert.equal(index._indices[len / 4 - 1], 400);
});

test('skips sorting less than nodeSize number of rectangles', () => {
    const numItems = 14;
    const nodeSize = 16;
    const index = createSmallIndex(numItems, nodeSize);

    // compute expected root box extents
    let rootXMin = Infinity;
    let rootYMin = Infinity;
    let rootXMax = -Infinity;
    let rootYMax = -Infinity;
    for (let i = 0; i < 4 * numItems; i += 4) {
        if (data[i] < rootXMin) rootXMin = data[i];
        if (data[i + 1] < rootYMin) rootYMin = data[i + 1];
        if (data[i + 2] > rootXMax) rootXMax = data[i + 2];
        if (data[i + 3] > rootYMax) rootYMax = data[i + 3];
    }

    // sort should be skipped, ordered progressing indices expected
    const expectedIndices = [];
    for (let i = 0; i < numItems; ++i) {
        expectedIndices.push(i);
    }
    expectedIndices.push(0);

    const len = index._boxes.length;

    assert.deepEqual([...index._indices], expectedIndices);
    assert.equal(len, (numItems + 1) * 4);
    assert.deepEqual([...index._boxes.subarray(len - 4, len)], [rootXMin, rootYMin, rootXMax, rootYMax]);
});

test('performs bbox search', () => {
    const index = createIndex();

    const ids = index.search(40, 40, 60, 60);

    const results = [];
    for (let i = 0; i < ids.length; i++) {
        results.push(data[4 * ids[i]]);
        results.push(data[4 * ids[i] + 1]);
        results.push(data[4 * ids[i] + 2]);
        results.push(data[4 * ids[i] + 3]);
    }

    assert.deepEqual(results.sort(compare), [57, 59, 58, 59, 48, 53, 52, 56, 40, 42, 43, 43, 43, 41, 47, 43].sort(compare));
});

test('collects a fully contained tree with a partial last node', () => {
    const index = new Flatbush(65, 4);
    for (let i = 0; i < 65; i++) index.add(i, i);
    index.finish();

    const ids = index.search(0, 0, 64, 64);
    const filtered = index.search(0, 0, 64, 64, (i, x0, y0, x1, y1) => {
        assert.deepEqual([x0, y0, x1, y1], [i, i, i, i]);
        return i % 2 === 0;
    });
    assert.deepEqual(filtered, ids.filter(i => i % 2 === 0));
    assert.deepEqual(ids.sort(compare), Array.from({length: 65}, (_, i) => i));
});

test('checks for collisions with an early exit', () => {
    for (const nodeSize of [2, 16]) {
        const index = createSmallIndex(100, nodeSize);
        for (let i = 0; i < 100; i++) {
            const x = (i * 19) % 109 - 5;
            const y = (i * 53) % 103 - 3;
            const box = [x, y, x + i % 31, y + i % 29];
            const ids = index.search(...box);
            const filter = id => id % 3 === 0;
            assert.equal(index.collides(...box), ids.length > 0);
            assert.equal(index.collides(...box, filter), ids.some(filter));

            let calls = 0;
            index.collides(...box, () => ++calls > 0);
            assert.equal(calls, Math.min(ids.length, 1));
        }
    }
    assert.throws(() => new Flatbush(1).collides(0, 0, 1, 1));
});

test('reconstructs an index from array buffer', () => {
    const index = createIndex();
    const index2 = Flatbush.from(index.data);

    assert.deepEqual(index, index2);
});

test('throws an error when reconstructing an index from array buffer if not 8-byte aligned', () => {
    const index = createIndex();
    const byteOffset = 12;
    const newArrayBuffer = new ArrayBuffer(index.data.byteLength + byteOffset);
    const newView = new Uint8Array(newArrayBuffer, byteOffset);
    newView.set(new Uint8Array(index.data));

    assert.throws(() => {
        Flatbush.from(newArrayBuffer, byteOffset);
    });
});

test('reconstructs an index from array buffer at a byte offset', () => {
    const index = createIndex();
    const byteOffset = 16;
    const newArrayBuffer = new ArrayBuffer(index.data.byteLength + byteOffset);
    const newView = new Uint8Array(newArrayBuffer, byteOffset);
    newView.set(new Uint8Array(index.data));

    const index2 = Flatbush.from(newArrayBuffer, byteOffset);

    assert.deepEqual(index._boxes, index2._boxes);
    assert.deepEqual(index._indices, index2._indices);
    assert.equal(index.numItems, index2.numItems);
    assert.equal(index.nodeSize, index2.nodeSize);
    assert.deepEqual(index._levelBounds, index2._levelBounds);
    assert.notEqual(index.byteOffset, index2.byteOffset);
});

test('uses stored coordinates for the bounds of a Float32 index', () => {
    const index = new Flatbush(1, 16, Float32Array);
    index.add(0.1, 0.2);
    index.finish();

    const bounds = [index.minX, index.minY, index.maxX, index.maxY];
    const restored = Flatbush.from(index.data);
    assert.deepEqual(index.search(index.minX, index.minY, index.maxX, index.maxY), [0]);
    assert.deepEqual(bounds, [restored.minX, restored.minY, restored.maxX, restored.maxY]);
});

test('defaults to adding a point when not providing maxX/maxY', () => {
    const index = new Flatbush(1);
    index.add(10, 10);
    index.finish();
    assert.deepEqual(index.search(0, 0, 20, 20), [0]);
});

test('throws an error if added fewer items than the index size', () => {
    assert.throws(() => {
        const index = new Flatbush(data.length / 4);
        index.finish();
    });
});

test('trims an over-allocated index to the number of added items', () => {
    for (const numAdded of [16, 17, 50]) {
        const index = new Flatbush(data.length / 4);
        for (let i = 0; i < 4 * numAdded; i += 4) {
            index.add(data[i], data[i + 1], data[i + 2], data[i + 3]);
        }
        index.trim();
        index.finish();

        assert.equal(index.numItems, numAdded);
        assert.deepEqual(new Uint8Array(index.data), new Uint8Array(createSmallIndex(numAdded).data));
    }
});

test('throws an error if searching before indexing', () => {
    assert.throws(() => {
        const index = new Flatbush(data.length / 4);
        index.search(0, 0, 20, 20);
    });
});

function assertEmpty(index) {
    assert.equal(index.numItems, 0);
    assert.deepEqual([index.minX, index.minY, index.maxX, index.maxY], [Infinity, Infinity, -Infinity, -Infinity]);
    assert.deepEqual(index.search(-Infinity, -Infinity, Infinity, Infinity), []);
    assert.deepEqual(index.search(0, 0, 0, 0, () => true), []);
    assert.equal(index.collides(-Infinity, -Infinity, Infinity, Infinity), false);
    assert.equal(index.collides(0, 0, 0, 0, () => true), false);
    assert.deepEqual(index.neighbors(0, 0), []);
    assert.deepEqual(index.neighbors(0, 0, 1), []);
    assert.deepEqual(index.neighbors(0, 0, 5, 10), []);
    assert.deepEqual(index.neighbors(0, 0, Infinity, Infinity, () => true), []);
}

test('indexes and queries an empty index', {timeout: 1000}, () => {
    for (const ArrayType of [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array,
        Int32Array, Uint32Array, Float32Array, Float64Array]) {
        for (const nodeSize of [2, 16]) {
            const index = new Flatbush(0, nodeSize, ArrayType);
            assert.throws(() => index.search(0, 0, 1, 1), {message: 'Data not yet indexed - call index.finish().'});
            index.finish();
            assertEmpty(index);
            assert.throws(() => index.finish());

            const restored = Flatbush.from(index.data);
            assert.equal(restored.ArrayType, ArrayType);
            assert.equal(restored.nodeSize, nodeSize);
            assert.deepEqual(restored._levelBounds, [0, 4]);
            assertEmpty(restored);
        }
    }
    assertEmpty(Flatbush.from(createEmptyIndex(SharedArrayBuffer).data));
    assert.equal(createEmptyIndex()._boxes.length, 4);
});

function createEmptyIndex(ArrayBufferType = ArrayBuffer) {
    const index = new Flatbush(0, 16, Float64Array, ArrayBufferType);
    index.finish();
    return index;
}

test('trims an index with no added items', () => {
    for (const numItems of [1, 16, 100]) {
        const index = new Flatbush(numItems);
        index.trim();
        index.finish();
        assertEmpty(index);
        assert.deepEqual(new Uint8Array(index.data), new Uint8Array(createEmptyIndex().data));
    }
});

test('throws when adding items to an empty index', () => {
    const index = new Flatbush(0);
    index.add(0, 0);
    assert.throws(() => index.finish(), {message: 'Added 1 items when expected 0.'});
});

test('performs a k-nearest-neighbors query', () => {
    const index = createIndex();
    const ids = index.neighbors(50, 50, 3);
    assert.deepEqual(ids.sort(compare), [31, 6, 75].sort(compare));
});

test('k-nearest-neighbors query accepts maxDistance', () => {
    const index = createIndex();
    const ids = index.neighbors(50, 50, Infinity, 12);
    assert.deepEqual(ids.sort(compare), [6, 29, 31, 75, 85].sort(compare));
});

test('k-nearest-neighbors query accepts filterFn', () => {
    const index = createIndex();
    const ids = index.neighbors(50, 50, 6, Infinity, i => i % 2 === 0);
    assert.deepEqual(ids.sort(compare), [6, 16, 18, 24, 54, 80].sort(compare));
});

test('neighbors can query the same index inside a filter', () => {
    const index = new Flatbush(3);
    for (let i = 0; i < 3; i++) index.add(i, 0);
    index.finish();

    const ids = index.neighbors(2, 0, 3, Infinity, i => index.neighbors(i, 0, 1)[0] === i);
    assert.deepEqual(ids, [2, 1, 0]);
});

test('neighbors starts clean after a filter throws', () => {
    const index = new Flatbush(2);
    index.add(0, 0);
    index.add(10, 0);
    index.finish();
    const error = new Error('filter error');
    assert.throws(() => index.neighbors(0, 0, Infinity, Infinity, (i) => {
        if (i === 1) throw error;
        return true;
    }), e => e === error);
    assert.deepEqual(index.neighbors(10, 0, Infinity, 0), [1]);
});

test('zero nearest-neighbor limit skips traversal and filtering', () => {
    const index = createIndex();
    assert.deepEqual(index.neighbors(0, 0, 0), []);
    assert.deepEqual(index.neighbors(0, 0, 0, Infinity, () => assert.fail('filter must not run')), []);
});

test('performs a k-nearest-neighbors query with all items', () => {
    const index = createIndex();
    const ids = index.neighbors(50, 50);
    assert.equal(ids.length, data.length >> 2);
});

test('neighbors grows and reuses the heap for a wide node', () => {
    const index = new Flatbush(256, 256);
    for (let i = 0; i < 256; i++) index.add(i, 0);
    index.finish();

    assert.deepEqual(index.neighbors(0, 0, 3), [0, 1, 2]);
    assert.deepEqual(index.neighbors(255, 0), Array.from({length: 256}, (_, i) => 255 - i));
});

test('returns index of newly-added rectangle', () => {
    const count = 5;
    const index = new Flatbush(count);

    const ids = [];
    for (let i = 0; i < count; i++) {
        const id = index.add(data[4 * i], data[4 * i + 1], data[4 * i + 2], data[4 * i + 3]);
        ids.push(id);
    }

    const expectedSequence = Array.from(Array(count), (v, i) => i);
    assert.deepEqual(ids, expectedSequence);
});

test('creates an index using SharedArrayBuffer', () => {
    const index = createIndexSharedArrayBuffer();
    assert(index.data instanceof SharedArrayBuffer);
});

test('reconstructs an index from SharedArrayBuffer', () => {
    const index = createIndexSharedArrayBuffer();
    const index2 = Flatbush.from(index.data);

    assert.deepEqual(index, index2);
});

test('sorting should work with an unbalanced dataset', () => {
    const n = 15000;
    const index = new Flatbush(2 * n);

    function linspace(start, stop, num, endpoint = true) {
        const div = endpoint ? (num - 1) : num;
        const step = (stop - start) / div;
        return Array.from({length: num}, (_, i) => start + step * i);
    }

    const items = linspace(0, 1000, n);
    const items2 = linspace(0, 1000, n);

    for (const p of items) {
        index.add(p, 0, p, 0);
    }

    for (const p of items2) {
        index.add(p, 0, p, 0);
    }

    index.finish();

    assert.doesNotThrow(() => {
        index.search(-100, -1, 15000, 1);
    });
});

test('sorting should work with duplicates', () => {
    const n = 55000 + 5500 + 7700;
    const index = new Flatbush(n);

    let x = 0;

    for (let p = 0; p < 55000; p++) {
        index.add(x, 3.0, x, 3.0);
        x++;
    }

    for (let p = 0; p < 5500; p++) {
        index.add(x, 4.0, x, 4.0);
        x++;
    }

    for (let p = 0; p < 7700; p++) {
        index.add(x, 5.0, x, 5.0);
        x++;
    }

    index.finish();

    assert.doesNotThrow(() => {
        index.search(0.5, -1, 6.5, 1);
    });
});

test('Hilbert order visits adjacent grid points across byte boundaries', () => {
    for (const shift of [0, 4, 8, 11]) {
        const index = new Flatbush(32 * 32 + 1);
        for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 32; x++) index.add(x << shift, y << shift);
        }
        index.add(65535, 65535); // keep the mapping to 16-bit coordinates exact
        index.finish();

        const ids = [...index._indices.subarray(0, index.numItems)].filter(i => i < 1024);
        assert.equal(ids[0], 0);
        for (let i = 1; i < ids.length; i++) {
            const a = ids[i - 1], b = ids[i];
            assert.equal(Math.abs((a & 31) - (b & 31)) + Math.abs((a >> 5) - (b >> 5)), 1);
        }
    }
});

test('sorting preserves item coordinates and query results across array types and tree shapes', () => {
    let seed = 123456789;
    const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        return seed >>> 0;
    };

    for (const ArrayType of [Float64Array, Float32Array, Int32Array, Uint16Array, Uint8Array]) {
        for (const [n, nodeSize] of [[17, 16], [2047, 7], [2048, 16], [8191, 16], [8192, 16], [16385, 7], [17000, 64]]) {
            const index = new Flatbush(n, nodeSize, ArrayType);
            const coords = new ArrayType(n * 4);
            for (let i = 0; i < n; i++) {
                const x = random() % 200;
                const y = random() % 200;
                const w = random() % 20;
                const h = random() % 20;
                coords.set([x, y, x + w, y + h], i * 4);
                index.add(x, y, x + w, y + h);
            }
            index.finish();

            const ids = new Set();
            for (let i = 0; i < n; i++) {
                const id = index._indices[i];
                ids.add(id);
                for (let j = 0; j < 4; j++) {
                    assert.equal(index._boxes[i * 4 + j], coords[id * 4 + j]);
                }
            }
            assert.equal(ids.size, n);

            const restored = Flatbush.from(index.data);
            for (let q = 0; q < 10; q++) {
                const x = random() % 220;
                const y = random() % 220;
                const expected = [];
                for (let i = 0; i < n; i++) {
                    const p = i * 4;
                    if (coords[p] <= x + 20 && coords[p + 1] <= y + 20 &&
                        coords[p + 2] >= x && coords[p + 3] >= y) expected.push(i);
                }
                assert.deepEqual(restored.search(x, y, x + 20, y + 20).sort(compare), expected);
            }
        }
    }
});

test('single nearest neighbor matches brute force with ties, filters and distance limits', () => {
    const index = createIndex();
    const filters = [undefined, i => i % 2 === 0, () => false];
    for (const filter of filters) {
        for (const maxDistance of [0, 5, 20, Infinity]) {
            for (let x = -10; x <= 110; x += 10) {
                for (let y = -10; y <= 110; y += 10) {
                    let best = Infinity;
                    const distances = [];
                    for (let i = 0; i < data.length / 4; i++) {
                        const p = i * 4;
                        const dx = Math.max(data[p] - x, 0, x - data[p + 2]);
                        const dy = Math.max(data[p + 1] - y, 0, y - data[p + 3]);
                        const dist = dx * dx + dy * dy;
                        distances.push(dist);
                        if ((!filter || filter(i)) && dist <= maxDistance ** 2) best = Math.min(best, dist);
                    }
                    const result = index.neighbors(x, y, 1, maxDistance, filter);
                    assert.equal(result.length, best === Infinity ? 0 : 1);
                    if (result.length) {
                        assert.equal(distances[result[0]], best);
                        assert.ok(!filter || filter(result[0]));
                    }
                    assert.deepEqual(index.neighbors(x, y, 1, maxDistance, filter), result);
                }
            }
        }
    }
});

test('single nearest neighbor includes an item exactly at the distance limit', () => {
    const index = new Flatbush(2);
    index.add(3, 4);
    index.add(30, 40);
    index.finish();
    assert.deepEqual(index.neighbors(0, 0, 1, 5), [0]);
    assert.deepEqual(index.neighbors(0, 0, 1, 4), []);
    assert.deepEqual(index.neighbors(30, 40, 1, 0), [1]);
    assert.deepEqual(index.neighbors(3, 4, 1, 0), [0]);
});

test('throws on NaN coordinates when indexing or reconstructing', () => {
    for (const n of [5, 1001]) {
        const index = new Flatbush(n);
        for (let i = 0; i < n; i++) {
            if (i === 3) index.add(i, i, i + 1, NaN);
            else index.add(i, i, i + 1, i + 1);
        }
        assert.throws(() => index.finish(), {message: 'Data has items with NaN coordinates.'});
        assert.throws(() => index.search(0, 0, 1, 1));
    }

    const index = createIndex();
    const buf = index.data.slice(0);
    new Float64Array(buf, 8, index._boxes.length)[index._boxes.length - 1] = NaN;
    assert.throws(() => Flatbush.from(buf), {message: 'Data has items with NaN coordinates.'});
});

test('neighbors returns nothing for a NaN query point', () => {
    const index = createIndex();
    assert.deepEqual(index.neighbors(NaN, 50), []);
    assert.deepEqual(index.neighbors(50, NaN, 1), []);
});

test('neighbors returns nothing for invalid result or distance limits', () => {
    const index = new Flatbush(3);
    index.add(0, 0);
    index.add(3, 4);
    index.add(10, 0);
    index.finish();

    for (const maxResults of [-1, NaN]) {
        assert.deepEqual(index.neighbors(0, 0, maxResults), []);
    }
    for (const maxDistance of [-5, NaN]) {
        assert.deepEqual(index.neighbors(0, 0, Infinity, maxDistance), []);
        assert.deepEqual(index.neighbors(0, 0, 1, maxDistance), []);
    }
    // A fractional limit is truncated, like other count arguments.
    assert.deepEqual(index.neighbors(0, 0, 1.5), [0]);
    assert.deepEqual(index.neighbors(0, 0, 0.5), []);
});

test('both radix sorts preserve insertion order for identical Hilbert values', () => {
    for (const n of [2047, 2048, 999, 30000]) {
        const index = new Flatbush(n);
        for (let i = 0; i < n; i++) index.add(i % 3, 0);
        index.finish();
        const ids = index.search(1, 0, 1, 0).sort(compare);
        assert.equal(ids.length, Math.floor((n + 1) / 3));
        assert.ok(ids.every(i => i % 3 === 1));
        const sorted = [...index._indices.subarray(0, n)];
        assert.deepEqual(sorted.filter(i => i % 3 === 1), ids);
    }
});

test('coerces numeric strings and fractional node sizes', () => {
    const index = new Flatbush('20', 4.5);
    const expected = new Flatbush(20, 4);
    for (let i = 0; i < 20; i++) {
        index.add(i, i);
        expected.add(i, i);
    }
    index.finish();
    expected.finish();
    assert.deepEqual(index, expected);
    assert.equal(Flatbush.from(index.data).search(0, 0, 19, 19).length, 20);
    assert.equal(new Flatbush(10, NaN).nodeSize, 2);
});

test('rejects invalid numItems and ArrayType', () => {
    assert.throws(() => new Flatbush(2.5), {message: 'Unexpected numItems value: 2.5.'});
    assert.throws(() => new Flatbush('foo'), {message: 'Unexpected numItems value: foo.'});
    assert.throws(() => new Flatbush(), {message: 'Missing required argument: numItems.'});
    for (const numItems of [-1, NaN, 1.5, Infinity]) {
        assert.throws(() => new Flatbush(numItems), {message: `Unexpected numItems value: ${numItems}.`});
    }
    assert.throws(() => new Flatbush(10, 16, Array), {message: 'Unexpected typed array class: Array.'});
});
