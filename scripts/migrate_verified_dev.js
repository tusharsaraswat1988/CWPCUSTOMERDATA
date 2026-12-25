'use strict';
const {resolveVerifiedMigrationDatabaseUrl}=require('../lib/testDbGuard');
const {runMigration}=require('../migrations/migrate');
(async()=>{
 const target=resolveVerifiedMigrationDatabaseUrl();
 const env={...process.env,NODE_ENV:'development',DATABASE_URL:target.pooledUrl||target.url,DATABASE_URL_UNPOOLED:target.url};
 const result=await runMigration({env,source:'cli_migrate'});
 if(result?.skipped)throw new Error('Development migration skipped');
 console.log('Verified development migration complete');
})().catch(e=>{console.error(e.message);process.exitCode=1});
