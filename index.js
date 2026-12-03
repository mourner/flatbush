const ARRAY_TYPES = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
const VERSION = 3; // serialized format version

/** @typedef {Int8ArrayConstructor | Uint8ArrayConstructor | Uint8ClampedArrayConstructor | Int16ArrayConstructor | Uint16ArrayConstructor | Int32ArrayConstructor | Uint32ArrayConstructor | Float32ArrayConstructor | Float64ArrayConstructor} TypedArrayConstructor */
/** @typedef {Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array} TypedArray */

export default class Flatbush {

    /**
     * Recreate a Flatbush index from raw `ArrayBuffer` or `SharedArrayBuffer` data.
     * @param {ArrayBufferLike} data
     * @param {number} [byteOffset=0] byte offset to the start of the Flatbush buffer in the referenced ArrayBuffer.
     * @returns {Flatbush} index
     */
    static from(data, byteOffset = 0) {
        if (byteOffset % 8 !== 0) {
            throw new Error('byteOffset must be 8-byte aligned.');
        }

        if (!data || data.byteLength === undefined || 'buffer' in data) {
            throw new Error('Data must be an instance of ArrayBuffer or SharedArrayBuffer.');
        }

        const [magic, versionAndType] = new Uint8Array(data, byteOffset + 0, 2);
        if (magic !== 0xfb) {
            throw new Error('Data does not appear to be in a Flatbush format.');
        }
        const version = versionAndType >> 4;
        if (version !== VERSION) {
            throw new Error(`Got v${version} data when expected v${VERSION}.`);
        }
        const ArrayType = ARRAY_TYPES[versionAndType & 0x0f];
        if (!ArrayType) {
            throw new Error('Unrecognized array type.');
        }
        const [nodeSize] = new Uint16Array(data, byteOffset + 2, 1);
        const [numItems] = new Uint32Array(data, byteOffset + 4, 1);

        return new Flatbush(numItems, nodeSize, ArrayType, undefined, data, byteOffset);
    }

    /**
     * Create a Flatbush index that will hold a given number of items.
     * @param {number} numItems
     * @param {number} [nodeSize=16] Size of the tree node (16 by default).
     * @param {TypedArrayConstructor} [ArrayType=Float64Array] The array type used for coordinates storage (`Float64Array` by default).
     * @param {ArrayBufferConstructor | SharedArrayBufferConstructor} [ArrayBufferType=ArrayBuffer] The array buffer type used to store data (`ArrayBuffer` by default).
     * @param {ArrayBufferLike} [data] (Only used internally)
     * @param {number} [byteOffset=0] (Only used internally)
     */
    constructor(numItems, nodeSize = 16, ArrayType = Float64Array, ArrayBufferType = ArrayBuffer, data, byteOffset = 0) {
        if (numItems === undefined) throw new Error('Missing required argument: numItems.');
        if (!Number.isInteger(+numItems) || numItems <= 0) throw new Error(`Unexpected numItems value: ${numItems}.`);

        const arrayTypeIndex = ARRAY_TYPES.indexOf(ArrayType);
        if (arrayTypeIndex < 0) throw new Error(`Unexpected typed array class: ${ArrayType?.name}.`);

        this.numItems = +numItems;
        this.nodeSize = Math.min(Math.max(Math.floor(nodeSize) || 2, 2), 65535);
        this.byteOffset = byteOffset;

        // calculate the total number of nodes in the R-tree to allocate space for
        // and the index of each tree level (used in search later)
        let n = this.numItems;
        let numNodes = n;
        this._levelBounds = [n * 4];
        do {
            n = Math.ceil(n / this.nodeSize);
            numNodes += n;
            this._levelBounds.push(numNodes * 4);
        } while (n !== 1);

        this.ArrayType = ArrayType;
        this.IndexArrayType = numNodes < 16384 ? Uint16Array : Uint32Array;

        const nodesByteSize = numNodes * 4 * ArrayType.BYTES_PER_ELEMENT;

        /** @type {new(b: ArrayBufferLike, o: number, l: number) => TypedArray} */
        const BoxCtor = ArrayType;
        /** @type {new(b: ArrayBufferLike, o: number, l: number) => Uint16Array | Uint32Array} */
        const IdxCtor = this.IndexArrayType;

        if (data) {
            this.data = data;
            this._boxes = new BoxCtor(data, byteOffset + 8, numNodes * 4);
            this._indices = new IdxCtor(data, byteOffset + 8 + nodesByteSize, numNodes);

            this._pos = numNodes * 4;
            this.minX = this._boxes[this._pos - 4];
            this.minY = this._boxes[this._pos - 3];
            this.maxX = this._boxes[this._pos - 2];
            this.maxY = this._boxes[this._pos - 1];
            if (hasNaN(this._boxes, this._pos - 4)) throw new Error('Data has items with NaN coordinates.');

        } else {
            const data = this.data = new ArrayBufferType(8 + nodesByteSize + numNodes * this.IndexArrayType.BYTES_PER_ELEMENT);
            this._boxes = new BoxCtor(data, 8, numNodes * 4);
            this._indices = new IdxCtor(data, 8 + nodesByteSize, numNodes);
            this._pos = 0;
            this.minX = Infinity;
            this.minY = Infinity;
            this.maxX = -Infinity;
            this.maxY = -Infinity;

            new Uint8Array(data, 0, 2).set([0xfb, (VERSION << 4) + arrayTypeIndex]);
            new Uint16Array(data, 2, 1)[0] = this.nodeSize;
            new Uint32Array(data, 4, 1)[0] = this.numItems;
        }

        // neighbors: a binary min-heap of node and item ids by squared distance, grown on demand and kept between calls
        this._heapIds = new Uint32Array(64);
        this._heapDists = new Float64Array(64);
        this._heapSize = 0;
    }

    /**
     * Shrink the index to the number of rectangles actually added, when fewer than `numItems`.
     * Reallocates a smaller buffer and copies the data over. Must be called before `finish()`.
     */
    trim() {
        const numAdded = this._pos >> 2;
        if (numAdded >= this.numItems) return;

        const ArrayBufferType = /** @type {ArrayBufferConstructor} */ (this.data.constructor);
        const trimmed = new Flatbush(numAdded, this.nodeSize, this.ArrayType, ArrayBufferType);
        trimmed._boxes.set(this._boxes.subarray(0, numAdded * 4));
        trimmed._indices.set(this._indices.subarray(0, numAdded));

        // adopt the smaller storage; _pos, bbox and the heap are already correct on `this`
        this.numItems = numAdded;
        this.data = trimmed.data;
        this._boxes = trimmed._boxes;
        this._indices = trimmed._indices;
        this._levelBounds = trimmed._levelBounds;
        this.IndexArrayType = trimmed.IndexArrayType;
        this.byteOffset = 0;
    }

    /**
     * Add a given rectangle to the index.
     * @param {number} minX
     * @param {number} minY
     * @param {number} maxX
     * @param {number} maxY
     * @returns {number} A zero-based, incremental number that represents the newly added rectangle.
     */
    add(minX, minY, maxX = minX, maxY = minY) {
        const pos = this._pos;
        const index = pos >> 2;
        const boxes = this._boxes;
        this._indices[index] = index;
        boxes[pos] = minX;
        boxes[pos + 1] = minY;
        boxes[pos + 2] = maxX;
        boxes[pos + 3] = maxY;
        this._pos = pos + 4;

        if (minX < this.minX) this.minX = minX;
        if (minY < this.minY) this.minY = minY;
        if (maxX > this.maxX) this.maxX = maxX;
        if (maxY > this.maxY) this.maxY = maxY;

        return index;
    }

    /** Perform indexing of the added rectangles. */
    finish() {
        if (this._pos >> 2 !== this.numItems) {
            throw new Error(`Added ${this._pos >> 2} items when expected ${this.numItems}.`);
        }
        const {_boxes: boxes, numItems, minX, minY, nodeSize, _indices: indices, _levelBounds: levelBounds} = this;
        // with only one node, there's nothing to sort
        if (numItems > nodeSize) {
            const width = (this.maxX - minX) || 1;
            const height = (this.maxY - minY) || 1;
            // radix sort is much faster on large inputs, but its setup costs dominate on small ones;
            // it also needs scratch space of the same size, allocated here as the second half
            const useRadix = numItems >= 1024;
            const hilbertValues = new Int32Array(useRadix ? numItems * 2 : numItems);
            const hilbertMax = (1 << 16) - 1;
            const sx = hilbertMax / width;
            const sy = hilbertMax / height;

            // map item centers into Hilbert coordinate space and calculate Hilbert values
            for (let i = 0, pos = 0; i < numItems; i++) {
                const itemMinX = boxes[pos++];
                const itemMinY = boxes[pos++];
                const itemMaxX = boxes[pos++];
                const itemMaxY = boxes[pos++];
                const x = (sx * ((itemMinX + itemMaxX) / 2 - minX)) | 0;
                const y = (sy * ((itemMinY + itemMaxY) / 2 - minY)) | 0;
                hilbertValues[i] = hilbert(x, y);
            }

            // sort items by their Hilbert value (for packing later)
            if (useRadix) {
                radixSort(hilbertValues, boxes, indices, numItems, this.ArrayType);
            } else {
                sort(hilbertValues, boxes, indices, 0, numItems - 1, nodeSize);
            }
        }

        // generate nodes at each tree level, bottom-up
        let pos = numItems * 4;
        for (let i = 0, readPos = 0; i < levelBounds.length - 1; i++) {
            const end = levelBounds[i];

            // generate a parent node for each block of consecutive <nodeSize> nodes
            while (readPos < end) {
                const nodeIndex = readPos;

                // calculate bbox for the new node
                let nodeMinX = boxes[readPos++];
                let nodeMinY = boxes[readPos++];
                let nodeMaxX = boxes[readPos++];
                let nodeMaxY = boxes[readPos++];
                for (let j = 1; j < nodeSize && readPos < end; j++) {
                    nodeMinX = Math.min(nodeMinX, boxes[readPos++]);
                    nodeMinY = Math.min(nodeMinY, boxes[readPos++]);
                    nodeMaxX = Math.max(nodeMaxX, boxes[readPos++]);
                    nodeMaxY = Math.max(nodeMaxY, boxes[readPos++]);
                }

                // add the new node to the tree data
                indices[pos >> 2] = nodeIndex;
                boxes[pos++] = nodeMinX;
                boxes[pos++] = nodeMinY;
                boxes[pos++] = nodeMaxX;
                boxes[pos++] = nodeMaxY;
            }
        }

        // Math.min/max propagate NaN, so the root bbox has a NaN if and only if some item does
        if (hasNaN(boxes, pos - 4)) throw new Error('Data has items with NaN coordinates.');
        this.minX = boxes[pos - 4];
        this.minY = boxes[pos - 3];
        this.maxX = boxes[pos - 2];
        this.maxY = boxes[pos - 1];
        this._pos = pos;
    }

    /**
     * Search the index by a bounding box.
     * @param {number} minX
     * @param {number} minY
     * @param {number} maxX
     * @param {number} maxY
     * @param {(index: number, x0: number, y0: number, x1: number, y1: number) => unknown} [filterFn] An optional function that is called on every found item; if supplied, only items for which this function returns a truthy value will be included in the results array.
     * @returns {number[]} An array of indices of items intersecting or touching the given bounding box.
     */
    search(minX, minY, maxX, maxY, filterFn) {
        if (this._pos !== this._boxes.length) {
            throw new Error('Data not yet indexed - call index.finish().');
        }
        const {_boxes: boxes, _levelBounds: levelBounds, _indices: indices, nodeSize} = this;
        const numItems4 = this.numItems * 4;

        /** @type {number | undefined} */
        let nodeIndex = boxes.length - 4;
        let level = levelBounds.length - 1; // start at the root level
        const q = [];
        const results = [];

        let contained = false; // whether the current node's bbox is fully inside the query

        while (nodeIndex !== undefined) {
            // find the end index of the node, capped at the level boundary
            const end = Math.min(nodeIndex + nodeSize * 4, levelBounds[level]);
            const isNode = nodeIndex >= numItems4;

            if (contained) {
                this._collectContained(nodeIndex, end, level, numItems4, results, filterFn);

            } else {
                // search through child nodes
                for (let /** @type {number} */ pos = nodeIndex; pos < end; pos += 4) {
                    // check if node bbox intersects with query bbox
                    const x0 = boxes[pos];
                    if (maxX < x0) continue;
                    const y0 = boxes[pos + 1];
                    if (maxY < y0) continue;
                    const x1 = boxes[pos + 2];
                    if (minX > x1) continue;
                    const y1 = boxes[pos + 3];
                    if (minY > y1) continue;

                    const index = indices[pos >> 2] | 0;

                    if (isNode) {
                        // node intersects; flag it as contained if its bbox is fully inside the query
                        const c = +(minX <= x0 && minY <= y0 && maxX >= x1 && maxY >= y1);
                        q.push(index | c, level - 1); // node; add it and its level to the search queue

                    } else if (filterFn === undefined || filterFn(index, x0, y0, x1, y1)) {
                        results.push(index); // leaf item
                    }
                }
            }

            level = /** @type {number} */ (q.pop());
            nodeIndex = q.pop();
            if (nodeIndex !== undefined) {
                contained = (nodeIndex & 1) === 1;
                nodeIndex &= ~1;
            }
        }

        return results;
    }

    /**
     * Collect all leaves of a subtree that's fully inside the query, skipping intersection tests.
     * Because the tree is packed bottom-up, those leaves occupy one contiguous block of the leaf
     * level, so we skip traversal entirely: descend to the first leaf, then sweep the flat range.
     * @param {number} nodeIndex
     * @param {number} end
     * @param {number} level
     * @param {number} numItems4
     * @param {number[]} results
     * @param {((index: number, x0: number, y0: number, x1: number, y1: number) => unknown) | undefined} filterFn
     */
    _collectContained(nodeIndex, end, level, numItems4, results, filterFn) {
        const boxes = this._boxes;
        const indices = this._indices;
        let pos = nodeIndex;
        for (let l = level; l > 0; l--) pos = indices[pos >> 2];
        const leafEnd = Math.min(pos + (end - nodeIndex) * this.nodeSize ** level, numItems4);
        if (filterFn === undefined) {
            for (; pos < leafEnd; pos += 4) results.push(indices[pos >> 2] | 0);
        } else {
            for (; pos < leafEnd; pos += 4) {
                const index = indices[pos >> 2] | 0;
                if (filterFn(index, boxes[pos], boxes[pos + 1], boxes[pos + 2], boxes[pos + 3])) results.push(index);
            }
        }
    }

    /**
     * Check whether any item intersects or touches a bounding box, stopping at the first match.
     * @param {number} minX
     * @param {number} minY
     * @param {number} maxX
     * @param {number} maxY
     * @param {(index: number, x0: number, y0: number, x1: number, y1: number) => unknown} [filterFn] An optional function that is called on found items; if supplied, only items for which this function returns a truthy value count as a match.
     * @returns {boolean} Whether a matching item was found.
     */
    collides(minX, minY, maxX, maxY, filterFn) {
        if (this._pos !== this._boxes.length) {
            throw new Error('Data not yet indexed - call index.finish().');
        }
        const {_boxes: boxes, _levelBounds: levelBounds, _indices: indices, nodeSize} = this;
        const numItems4 = this.numItems * 4;
        /** @type {number | undefined} */
        let nodeIndex = boxes.length - 4;
        let level = levelBounds.length - 1; // start at the root level
        const q = [];

        while (nodeIndex !== undefined) {
            const end = Math.min(nodeIndex + nodeSize * 4, levelBounds[level]);
            const isNode = nodeIndex >= numItems4;
            for (let /** @type {number} */ pos = nodeIndex; pos < end; pos += 4) {
                const x0 = boxes[pos];
                if (maxX < x0) continue;
                const y0 = boxes[pos + 1];
                if (maxY < y0) continue;
                const x1 = boxes[pos + 2];
                if (minX > x1) continue;
                const y1 = boxes[pos + 3];
                if (minY > y1) continue;
                const index = indices[pos >> 2] | 0;
                if (isNode) {
                    // a node fully inside the query has at least one item inside it too
                    if (filterFn === undefined && minX <= x0 && minY <= y0 && maxX >= x1 && maxY >= y1) return true;
                    q.push(index, level - 1);
                } else if (filterFn === undefined || filterFn(index, x0, y0, x1, y1)) {
                    return true;
                }
            }
            level = /** @type {number} */ (q.pop());
            nodeIndex = q.pop();
        }
        return false;
    }

    /**
     * Search items in order of distance from the given point.
     * @param {number} x
     * @param {number} y
     * @param {number} [maxResults=Infinity]
     * @param {number} [maxDistance=Infinity]
     * @param {(index: number) => unknown} [filterFn] An optional function for filtering the results.
     * @returns {number[]} An array of indices of items found.
     */
    neighbors(x, y, maxResults = Infinity, maxDistance = Infinity, filterFn) {
        if (this._pos !== this._boxes.length) {
            throw new Error('Data not yet indexed - call index.finish().');
        }
        if (maxResults === 0 || isNaN(x) || isNaN(y)) return [];
        const {_boxes: boxes, _levelBounds: levelBounds, _indices: indices, nodeSize} = this;
        const numItems4 = this.numItems * 4;
        const nodeSize4 = nodeSize * 4;
        const results = [];
        const maxDistSquared = maxDistance * maxDistance;

        // For a single nearest neighbor, keep the best leaf outside the queue and use its
        // distance to prune the search. Only tree nodes need to go through the heap.
        const trackNearest = maxResults === 1;
        let bound = maxDistSquared;
        let nearest = -1;

        // Tree nodes and leaves share the queue; encode leaves with LSB = 1 so we can tell them
        // apart with `& 1`. Seed with the root node — any priority works since the queue is empty.
        this._heapSize = 0;
        this._push((boxes.length - 4) << 1, 0);

        while (this._heapSize) {
            // No queued subtree can improve on the best leaf already found.
            if (trackNearest && nearest !== -1 && this._heapDists[0] >= bound) break;
            const top = this._heapIds[0];
            this._pop();

            // if the closest queued entry is a leaf, it's the next result in distance order
            if (top & 1) {
                results.push(top >>> 1);
                if (results.length === maxResults) break;
                continue;
            }

            const nodeIndex = top >>> 1;
            const isLeafLevel = nodeIndex < numItems4;
            const end = Math.min(nodeIndex + nodeSize4, upperBound(nodeIndex, levelBounds));

            for (let pos = nodeIndex; pos < end; pos += 4) {
                const minX = boxes[pos];
                const minY = boxes[pos + 1];
                const maxX = boxes[pos + 2];
                const maxY = boxes[pos + 3];
                const dx = Math.max(Math.max(minX - x, x - maxX), 0);
                const dy = Math.max(Math.max(minY - y, y - maxY), 0);
                const dist = dx * dx + dy * dy;
                if (dist > bound) continue;

                const childIndex = indices[pos >> 2] | 0;
                if (isLeafLevel) {
                    if (filterFn === undefined || filterFn(childIndex)) {
                        if (trackNearest) {
                            nearest = childIndex;
                            bound = dist;
                        } else {
                            this._push((childIndex << 1) | 1, dist); // leaf item (odd id)
                        }
                    }
                } else {
                    this._push(childIndex << 1, dist); // node (even id)
                }
            }
        }

        if (nearest !== -1) results.push(nearest);
        return results;
    }

    /** @param {number} id @param {number} dist */
    _push(id, dist) {
        let pos = this._heapSize++;
        if (pos === this._heapIds.length) {
            const ids = new Uint32Array(pos * 2), dists = new Float64Array(pos * 2);
            ids.set(this._heapIds);
            dists.set(this._heapDists);
            this._heapIds = ids;
            this._heapDists = dists;
        }
        const ids = this._heapIds, dists = this._heapDists;
        while (pos > 0) {
            const parent = (pos - 1) >> 1;
            const d = dists[parent];
            if (dist >= d) break;
            ids[pos] = ids[parent];
            dists[pos] = d;
            pos = parent;
        }
        ids[pos] = id;
        dists[pos] = dist;
    }

    _pop() {
        const ids = this._heapIds, dists = this._heapDists, last = --this._heapSize;
        if (last === 0) return;
        const id = ids[last], dist = dists[last], half = last >> 1;
        let pos = 0;
        while (pos < half) {
            const left = (pos << 1) + 1;
            const child = left + (+(left + 1 < last) & +(dists[left + 1] < dists[left]));
            if (dists[child] >= dist) break;
            ids[pos] = ids[child];
            dists[pos] = dists[child];
            pos = child;
        }
        ids[pos] = id;
        dists[pos] = dist;
    }
}

/**
 * @param {TypedArray} boxes
 * @param {number} pos
 */
function hasNaN(boxes, pos) {
    return isNaN(boxes[pos]) || isNaN(boxes[pos + 1]) || isNaN(boxes[pos + 2]) || isNaN(boxes[pos + 3]);
}

/**
 * Binary search for the first value in the array bigger than the given.
 * @param {number} value
 * @param {number[]} arr
 */
function upperBound(value, arr) {
    let i = 0;
    let j = arr.length - 1;
    while (i < j) {
        const m = (i + j) >> 1;
        if (arr[m] > value) {
            j = m;
        } else {
            i = m + 1;
        }
    }
    return arr[i];
}

/** @type {Uint32Array | undefined} */
let radixCounts; // counts for digits of 11, 11 and 10 bits, allocated on first use and shared by all later sorts

/**
 * Sort item ids by Hilbert value with three LSD radix passes, then reorder boxes to match.
 * @param {Int32Array} values Hilbert values, followed by scratch space of the same size
 * @param {TypedArray} boxes
 * @param {Uint16Array | Uint32Array} indices
 * @param {number} n
 * @param {TypedArrayConstructor} ArrayType
 */
function radixSort(values, boxes, indices, n, ArrayType) {
    if (!radixCounts) radixCounts = new Uint32Array(5120);
    const counts = radixCounts.fill(0);
    const ids = new Uint32Array(values.buffer, 4 * n, n);

    // the top digit flips its high bit to undo the signed offset applied in hilbert()
    for (let i = 0; i < n; i++) {
        const k = values[i];
        counts[k & 2047]++;
        counts[2048 + ((k >> 11) & 2047)]++;
        counts[4096 + ((k >>> 22) ^ 512)]++;
    }
    for (let i = 0, lo = 0, mid = 0, hi = 0; i < 2048; i++) {
        const c = counts[i];
        counts[i] = lo;
        lo += c;
        const d = counts[2048 + i];
        counts[2048 + i] = mid;
        mid += d;
        if (i < 1024) {
            const e = counts[4096 + i];
            counts[4096 + i] = hi;
            hi += e;
        }
    }
    for (let i = 0; i < n; i++) indices[counts[values[i] & 2047]++] = i;
    for (let i = 0; i < n; i++) {
        const id = indices[i];
        ids[counts[2048 + ((values[id] >> 11) & 2047)]++] = id;
    }
    for (let i = 0; i < n; i++) {
        const id = ids[i];
        indices[counts[4096 + ((values[id] >>> 22) ^ 512)]++] = id;
    }

    const col = new ArrayType(/** @type {ArrayBuffer} */ (values.buffer), 0, n);
    for (let c = 0; c < 4; c++) {
        for (let i = 0, k = c; i < n; i++, k += 4) col[i] = boxes[k];
        for (let i = 0, k = c; i < n; i++, k += 4) boxes[k] = col[indices[i]];
    }
}

/**
 * Custom quicksort that partially sorts bbox data alongside the hilbert values.
 * @param {Int32Array} values
 * @param {TypedArray} boxes
 * @param {Uint16Array | Uint32Array} indices
 * @param {number} left
 * @param {number} right
 * @param {number} nodeSize
 */
function sort(values, boxes, indices, left, right, nodeSize) {
    const stack = [left, right];

    while (stack.length) {
        const r = stack.pop() || 0;
        const l = stack.pop() || 0;

        if (r - l <= nodeSize && Math.floor(l / nodeSize) >= Math.floor(r / nodeSize)) continue;

        const a = values[l];
        const b = values[(l + r) >> 1];
        const c = values[r];
        const pivot = ((a > b) !== (a > c)) ? a :
            ((b < a) !== (b < c)) ? b : c;

        let i = l - 1;
        let j = r + 1;

        while (true) {
            do i++; while (values[i] < pivot);
            do j--; while (values[j] > pivot);
            if (i >= j) break;
            swap(values, boxes, indices, i, j);
        }

        stack.push(l, j, j + 1, r);
    }
}

/**
 * Swap two values and two corresponding boxes.
 * @param {Int32Array} values
 * @param {TypedArray} boxes
 * @param {Uint16Array | Uint32Array} indices
 * @param {number} i
 * @param {number} j
 */
function swap(values, boxes, indices, i, j) {
    const temp = values[i];
    values[i] = values[j];
    values[j] = temp;

    const k = 4 * i;
    const m = 4 * j;

    const a = boxes[k];
    const b = boxes[k + 1];
    const c = boxes[k + 2];
    const d = boxes[k + 3];
    boxes[k] = boxes[m];
    boxes[k + 1] = boxes[m + 1];
    boxes[k + 2] = boxes[m + 2];
    boxes[k + 3] = boxes[m + 3];
    boxes[m] = a;
    boxes[m + 1] = b;
    boxes[m + 2] = c;
    boxes[m + 3] = d;

    const e = indices[i];
    indices[i] = indices[j];
    indices[j] = e;
}

/**
 * Fast Hilbert curve algorithm by https://threadlocalmutex.com/
 * Ported from C++ https://github.com/rawrunprotected/hilbert_curves (public domain)
 * @param {number} x
 * @param {number} y
 */
function hilbert(x, y) {
    let a = x ^ y;
    let b = 0xFFFF ^ a;
    let c = 0xFFFF ^ (x | y);
    let d = x & (y ^ 0xFFFF);

    let A = a | (b >> 1);
    let B = (a >> 1) ^ a;
    let C = c ^ ((c >> 1) ^ (b & (d >> 1)));
    let D = d ^ ((a & (c >> 1)) ^ (d >> 1));

    a = (A & (A >> 2)) ^ (B & (B >> 2));
    b = (A & (B >> 2)) ^ (B & ((A ^ B) >> 2));
    c = C ^ ((A & (C >> 2)) ^ (B & (D >> 2)));
    d = D ^ ((B & (C >> 2)) ^ ((A ^ B) & (D >> 2)));

    A = (a & (a >> 4)) ^ (b & (b >> 4));
    B = (a & (b >> 4)) ^ (b & ((a ^ b) >> 4));
    C = c ^ ((a & (c >> 4)) ^ (b & (d >> 4)));
    D = d ^ ((b & (c >> 4)) ^ ((a ^ b) & (d >> 4)));

    c = C ^ ((A & (C >> 8)) ^ (B & (D >> 8)));
    d = D ^ ((B & (C >> 8)) ^ ((A ^ B) & (D >> 8)));

    c ^= c >> 1;
    d ^= d >> 1;
    a = x ^ y;
    b = d | (0xFFFF ^ (a | c));

    a = (a | (a << 8)) & 0x00FF00FF;
    a = (a | (a << 4)) & 0x0F0F0F0F;
    a = (a | (a << 2)) & 0x33333333;
    a = (a | (a << 1)) & 0x55555555;

    b = (b | (b << 8)) & 0x00FF00FF;
    b = (b | (b << 4)) & 0x0F0F0F0F;
    b = (b | (b << 2)) & 0x33333333;
    b = (b | (b << 1)) & 0x55555555;

    // shift into signed SMI range for performance
    return (((b << 1) | a) >>> 0) - 0x80000000;
}
