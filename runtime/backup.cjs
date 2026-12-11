const fs=require('node:fs'),p=require('node:path'),c=require('node:crypto');
const [action,dir,file]=process.argv.slice(2);
const pass=process.env.HST_BACKUP_PASSWORD;
if(!['backup','restore'].includes(action)||!dir||!file||!pass||pass.length<20)throw Error('Use backup|restore DATA_DIR ARCHIVE and HST_BACKUP_PASSWORD (20+ characters).');
if(action==='backup'){
 const state=fs.readFileSync(p.join(dir,'state.json')),key=fs.readFileSync(p.join(dir,'key'));
 JSON.parse(state);
 if(key.length!==32)throw Error('Invalid data key.');
 const salt=c.randomBytes(16),iv=c.randomBytes(12),cipher=c.createCipheriv('aes-256-gcm',c.scryptSync(pass,salt,32),iv);
 const body=JSON.stringify({state:state.toString('base64'),key:key.toString('base64')});
 fs.writeFileSync(file,Buffer.concat([salt,iv,cipher.update(body),cipher.final(),cipher.getAuthTag()]),{flag:'wx',mode:0o600});
}else{
 const input=fs.readFileSync(file);
 const decipher=c.createDecipheriv('aes-256-gcm',c.scryptSync(pass,input.subarray(0,16),32),input.subarray(16,28));
 decipher.setAuthTag(input.subarray(-16));
 const archive=JSON.parse(Buffer.concat([decipher.update(input.subarray(28,-16)),decipher.final()]));
 const state=Buffer.from(archive.state,'base64'),key=Buffer.from(archive.key,'base64');
 JSON.parse(state);
 if(key.length!==32)throw Error('Invalid data key.');
 fs.mkdirSync(dir,{mode:0o700});
 fs.writeFileSync(p.join(dir,'key'),key,{flag:'wx',mode:0o600});
 fs.writeFileSync(p.join(dir,'state.json'),state,{flag:'wx',mode:0o600});
}
