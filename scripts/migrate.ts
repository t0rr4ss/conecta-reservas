import { migrate, closeDatabase } from '../src/server/db';

migrate().then(async () => {
  console.log('Migrations aplicadas com sucesso.');
  await closeDatabase();
}).catch(error => {
  console.error('Falha na migração:', error.message);
  process.exitCode = 1;
});
