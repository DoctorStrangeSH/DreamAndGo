import {app,appCheck} from '../config/firebase.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-functions.js';
import {DreamCallableClient} from '../core/dream-callable-client.js';
function deserializeDream(dream){return{...dream,createdAt:dream.createdAt?new Date(dream.createdAt):new Date(),updatedAt:dream.updatedAt?new Date(dream.updatedAt):null};}
export class DreamsService{
 constructor(){this.cache=new Map();this.client=new DreamCallableClient({firebaseApp:app,check:appCheck,backendReady:document.querySelector('meta[name="firebase-functions-backend-ready"]')?.content?.trim().toLowerCase()==='true',functionsFactory:getFunctions,callableFactory:httpsCallable});}
 async getDreams(userId,filters={}){const key=`${userId||'current'}_${JSON.stringify(filters||{})}`;const cached=this.cache.get(key);if(cached&&Date.now()-cached.timestamp<30000)return cached.data;try{const dreams=(await this.client.list(filters)).map(deserializeDream);this.cache.set(key,{data:dreams,timestamp:Date.now()});return dreams;}catch(error){console.error('Ошибка загрузки мечт:',error);return[];}}
 async addDream(_userId,data){try{const result=await this.client.create({...data,progress:data.progress||0,steps:data.steps||[],isPublic:data.isPublic!==false});this.cache.clear();return{success:true,id:result.id};}catch(error){console.error('Ошибка добавления мечты:',error);return{success:false,error:error.message};}}
 async updateDream(_userId,dreamId,updates){try{await this.client.update(dreamId,updates);this.cache.clear();return{success:true};}catch(error){console.error('Ошибка обновления мечты:',error);return{success:false,error:error.message};}}
 async deleteDream(_userId,dreamId){try{await this.client.remove(dreamId);this.cache.clear();return{success:true};}catch(error){console.error('Ошибка удаления мечты:',error);return{success:false,error:error.message};}}
 async getDream(_userId,dreamId){try{return deserializeDream(await this.client.get(dreamId));}catch(error){console.error('Ошибка загрузки мечты:',error);return null;}}
 async updateUserStats(){return true;}
}
