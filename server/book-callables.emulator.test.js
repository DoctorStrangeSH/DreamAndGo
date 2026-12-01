import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createBookCallables } from './book-callables.js';
const host=process.env.FIRESTORE_EMULATOR_HOST, available=Boolean(host), projectId=process.env.GCLOUD_PROJECT||'demo-dream-and-go';
let app,db,endpoints;const uids=[];
class EmulatorHttpsError extends Error{constructor(code,message){super(message);this.code=code;}}
const token=()=>randomBytes(8).toString('hex');
before(async()=>{if(!available)return;assert.match(host,/^(127\.0\.0\.1|localhost):\d+$/);app=initializeApp({projectId},`books-emulator-${process.pid}`);db=getFirestore(app);const regs=[];endpoints=createBookCallables({onCall(options,handler){regs.push({options,handler});return handler;},HttpsError:EmulatorHttpsError,getFirestore:()=>db,FieldValue});assert.equal(regs.length,5);assert.ok(regs.every(x=>x.options.enforceAppCheck&&x.options.region==='europe-west3'));});
after(async()=>{if(!db)return;await Promise.all(uids.map(uid=>db.collection('users').doc(uid).delete().catch(()=>{})));if(app)await deleteApp(app);});
test('Firestore Emulator book CRUD is owner-scoped and stats remain server-owned',{skip:!available},async()=>{
 const owner='book-owner-'+token(),other='book-other-'+token();uids.push(owner,other);
 await Promise.all([db.collection('users').doc(owner).set({stats:{xp:75,books:0}}),db.collection('users').doc(other).set({stats:{xp:20,books:0}})]);
 const created=await endpoints.createMyBookV1({auth:{uid:owner},data:{title:'Dune',author:'Frank Herbert',status:'reading',genres:['Фантастика'],year:1965,totalPages:500,currentPage:120,userRating:9,review:'Great',notes:'',quotes:['Fear is the mind-killer'],isPublic:true}});
 assert.equal(created.success,true);
 assert.equal((await endpoints.listMyBooksV1({auth:{uid:owner},data:{genre:'Фантастика'}})).books.length,1);
 assert.deepEqual((await endpoints.listMyBooksV1({auth:{uid:other},data:{}})).books,[]);
 await assert.rejects(endpoints.getMyBookV1({auth:{uid:other},data:{bookId:created.id}}),e=>e.code==='not-found');
 await endpoints.updateMyBookV1({auth:{uid:owner},data:{bookId:created.id,updates:{status:'read',currentPage:500}}});
 assert.equal((await endpoints.getMyBookV1({auth:{uid:owner},data:{bookId:created.id}})).book.status,'read');
 assert.deepEqual((await db.collection('users').doc(owner).get()).get('stats'),{xp:100,level:1,books:1,booksRead:1,booksReading:0,booksWantToRead:0});
 assert.deepEqual((await db.collection('users').doc(other).get()).get('stats'),{xp:20,books:0});
 await endpoints.deleteMyBookV1({auth:{uid:owner},data:{bookId:created.id}});
 assert.equal((await db.collection('users').doc(owner).get()).get('stats.books'),0);
});
test('Firestore Emulator rejects forged book identity and fields',{skip:!available},async()=>{
 const uid='book-validation-'+token();uids.push(uid);await db.collection('users').doc(uid).set({stats:{}});
 await assert.rejects(endpoints.createMyBookV1({auth:{uid},data:{title:'Book',author:'Author',status:'read',uid:'other'}}),e=>e.code==='invalid-argument');
 await assert.rejects(endpoints.createMyBookV1({auth:{uid},data:{title:'Book',author:'Author',status:'read',extra:true}}),e=>e.code==='invalid-argument');
 assert.deepEqual((await db.collection('users').doc(uid).get()).get('stats'),{});
});
