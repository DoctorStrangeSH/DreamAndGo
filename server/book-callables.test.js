import test from 'node:test';
import assert from 'node:assert/strict';
import { createBookCallables } from './book-callables.js';
class TestHttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
function setup() {
 const registrations=[]; const endpoints=createBookCallables({
  onCall(options,handler){registrations.push({options,handler});return handler;},
  HttpsError:TestHttpsError,getFirestore(){throw new Error('Invalid request must not access database');},
  FieldValue:{serverTimestamp:()=> 'SERVER_TIMESTAMP'}
 }); return {registrations,endpoints};
}
test('book callables enforce App Check and region',()=>{const {registrations}=setup();assert.equal(registrations.length,5);assert.ok(registrations.every(x=>x.options.region==='europe-west3'&&x.options.enforceAppCheck===true));});
test('book callables reject unauthenticated callers',async()=>{const {endpoints}=setup();for(const endpoint of Object.values(endpoints))await assert.rejects(endpoint({data:{}}),e=>e.code==='unauthenticated');});
test('book create rejects forged identity and unknown fields',async()=>{const {endpoints}=setup();await assert.rejects(endpoints.createMyBookV1({auth:{uid:'owner'},data:{title:'Book',author:'Author',status:'read',uid:'other'}}),e=>e.code==='invalid-argument');});
test('book filters and IDs are validated',async()=>{const {endpoints}=setup();await assert.rejects(endpoints.listMyBooksV1({auth:{uid:'owner'},data:{status:'admin'}}),e=>e.code==='invalid-argument');await assert.rejects(endpoints.getMyBookV1({auth:{uid:'owner'},data:{bookId:'../other'}}),e=>e.code==='invalid-argument');});
test('book payload bounds and allowlist are enforced',async()=>{const {endpoints}=setup();const base={title:'Book',author:'Author',status:'reading'};for(const data of [{...base,title:' '},{...base,userRating:11},{...base,currentPage:99,totalPages:10},{...base,genres:['x'.repeat(81)]},{...base,quotes:['x'.repeat(2001)]},{...base,year:3001},{...base,unexpected:true}])await assert.rejects(endpoints.createMyBookV1({auth:{uid:'owner'},data}),e=>e.code==='invalid-argument');});
test('book update rejects empty and immutable updates',async()=>{const {endpoints}=setup();await assert.rejects(endpoints.updateMyBookV1({auth:{uid:'owner'},data:{bookId:'b1',updates:{}}}),e=>e.code==='invalid-argument');await assert.rejects(endpoints.updateMyBookV1({auth:{uid:'owner'},data:{bookId:'b1',updates:{createdAt:'forged'}}}),e=>e.code==='invalid-argument');});
