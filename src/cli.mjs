#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { Sandbox } from './index.mjs';
const [command='serve',...args]=process.argv.slice(2);
function option(name,fallback){const index=args.indexOf('--'+name);return index<0?fallback:args[index+1];}
try {
  if(command==='serve'){
    const sandbox=await Sandbox.start({port:Number(option('port',8787)),host:option('host','127.0.0.1'),database:option('db',':memory:'),token:process.env.SANDBOX_TOKEN,secret:process.env.SANDBOX_SECRET});
    console.log('Sandbox listening at '+sandbox.url);
    for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await sandbox.stop();process.exit(0);});
  } else if(command==='run'){
    const sandbox=new Sandbox(option('url','http://127.0.0.1:8787'),process.env.SANDBOX_TOKEN);
    await sandbox.run(JSON.parse(await readFile(args[0],'utf8')));console.log('Scenario passed');
  } else if(command==='reset'){
    await new Sandbox(option('url','http://127.0.0.1:8787'),process.env.SANDBOX_TOKEN).reset();
  } else if(command==='--help'||command==='help') console.log('wapp-sandbox serve [--port 8787] [--db state.sqlite]\nwapp-sandbox run scenario.json [--url URL]\nwapp-sandbox reset');
  else throw new Error('Unknown command: '+command);
} catch(error){console.error(error.message);process.exitCode=1;}
