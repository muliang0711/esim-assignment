import {randomBytes} from 'node:crypto';
import {readFileSync,appendFileSync} from 'node:fs';
const env=readFileSync('.env','utf8');
for(const name of ['PROVIDER_WEBHOOK_SECRET','QR_ENCRYPTION_KEY']){
 if(!new RegExp('^'+name+'=','m').test(env))appendFileSync('.env','\n'+name+'='+randomBytes(32).toString('hex')+'\n');
}
