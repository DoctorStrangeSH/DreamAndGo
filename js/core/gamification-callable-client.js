const REGION='europe-west3';
export class GamificationCallableClient{
 constructor({firebaseApp,check,backendReady=false,functionsFactory,callableFactory}){this.app=firebaseApp;this.check=check;this.backendReady=backendReady===true;this.functionsFactory=functionsFactory;this.callableFactory=callableFactory;}
 get isReady(){return Boolean(this.app&&this.check&&this.backendReady);}
 async invoke(name,payload={}){if(!this.isReady){const e=new Error('Сервер заданий пока не включён для этого окружения.');e.code='gamification/backend-not-ready';throw e;}const result=await this.callableFactory(this.functionsFactory(this.app,REGION),name)(payload);if(!result?.data||typeof result.data!=='object')throw new Error('Некорректный ответ сервера геймификации');return result.data;}
 async getTasks(){const r=await this.invoke('getMyDailyTasksV1');if(!Array.isArray(r.tasks))throw new Error('Некорректный список заданий');return r;}
 async claimTask(taskId){const r=await this.invoke('claimMyDailyTaskV1',{taskId});if(r.success!==true)throw new Error('Не удалось получить награду');return r;}
 async claimBonus(){const r=await this.invoke('claimMyDailyBonusV1');if(r.success!==true)throw new Error('Не удалось получить бонус');return r;}
}
