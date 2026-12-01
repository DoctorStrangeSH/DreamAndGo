const REGION='europe-west3';
export class DreamCallableClient{
 constructor({firebaseApp,check,backendReady=false,functionsFactory,callableFactory}){this.app=firebaseApp;this.appCheck=check;this.backendReady=backendReady===true;this.functionsFactory=functionsFactory;this.callableFactory=callableFactory;}
 get isReady(){return Boolean(this.app&&this.appCheck&&this.backendReady);}
 async invoke(name,payload={}){if(!this.isReady){const e=new Error('Сервер мечт пока не включён для этого окружения.');e.code='dream/backend-not-ready';throw e;}const result=await this.callableFactory(this.functionsFactory(this.app,REGION),name)(payload);if(!result?.data||typeof result.data!=='object')throw new Error('Сервер вернул некорректный ответ мечт.');return result.data;}
 async list(filters={}){const r=await this.invoke('listMyDreamsV1',filters);if(!Array.isArray(r.dreams))throw new Error('Некорректный список мечт.');return r.dreams;}
 async get(dreamId){const r=await this.invoke('getMyDreamV1',{dreamId});if(!r.dream||typeof r.dream!=='object')throw new Error('Мечта не найдена.');return r.dream;}
 async create(data){const r=await this.invoke('createMyDreamV1',data);if(r.success!==true||typeof r.id!=='string')throw new Error('Не удалось добавить мечту.');return r;}
 async update(dreamId,updates){const r=await this.invoke('updateMyDreamV1',{dreamId,updates});if(r.success!==true)throw new Error('Не удалось обновить мечту.');return r;}
 async remove(dreamId){const r=await this.invoke('deleteMyDreamV1',{dreamId});if(r.success!==true)throw new Error('Не удалось удалить мечту.');return r;}
}
