import { mkdir,copyFile } from 'node:fs/promises';
const dest=new URL('./dist/',import.meta.url);
await mkdir(dest,{recursive:true});
for(const file of ['index.html','docs.html','styles.css','app.mjs','landing.css','landing.mjs','story.css','studio.css']) await copyFile(new URL(file,import.meta.url),new URL(file,dest));
