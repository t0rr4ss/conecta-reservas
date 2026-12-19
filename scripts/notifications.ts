import { processOutbox } from '../src/server/notifications';
import { closeDatabase } from '../src/server/db';
processOutbox().then(async result=>{console.log(result);await closeDatabase();}).catch(error=>{console.error(error.message);process.exitCode=1;});
