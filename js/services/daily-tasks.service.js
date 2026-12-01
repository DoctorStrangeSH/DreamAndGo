import {app,appCheck} from '../config/firebase.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-functions.js';
import {GamificationCallableClient} from '../core/gamification-callable-client.js';
export class DailyTasksService{
 constructor(){this.client=new GamificationCallableClient({firebaseApp:app,check:appCheck,backendReady:document.querySelector('meta[name="firebase-functions-backend-ready"]')?.content?.trim().toLowerCase()==='true',functionsFactory:getFunctions,callableFactory:httpsCallable});}
 async getTodayTasks(_userId){try{return await this.client.getTasks();}catch(error){console.error('Ошибка загрузки заданий:',error);return null;}}
 async updateTaskProgress(){return null;}
 async claimTaskReward(_userId,taskId){try{const result=await this.client.claimTask(taskId);return result.xpGained;}catch(error){console.error('Ошибка получения награды:',error);return null;}}
 async claimBonusReward(){try{const result=await this.client.claimBonus();return result.xpGained;}catch(error){console.error('Ошибка получения бонуса:',error);return null;}}
 getTimeUntilReset(){const now=new Date();const tomorrow=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1));const diff=tomorrow-now;const hours=Math.floor(diff/3600000);const minutes=Math.floor((diff%3600000)/60000);return `${hours}ч ${minutes}м`;}
}
