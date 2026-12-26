import {randomUUID} from 'node:crypto'
const base=process.env.TEST_URL||'http://127.0.0.1:3000'
if(!['http://127.0.0.1:3000','https://twiggy-genie-dr20.onrender.com'].includes(base))throw Error('Select the local or published demo URL.')
const profile={email:'review-'+randomUUID()+'@example.org',password:randomUUID(),city:'Bengaluru',diet:'veg',allergens:['peanut'],address:'Demo street',budget:500}
for(const path of ['signup','login']){
 const res=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(profile)})
 if(!res.ok)throw Error(path+' failed: '+res.status)
 const {token}=await res.json()
 if(!token)throw Error('No session')
 await fetch(base+'/api/logout',{method:'POST',headers:{Authorization:'Bearer '+token}})
}
console.log('Sign in at',base,'\nEmail:',profile.email,'\nPassword:',profile.password,'\nKeep these temporary demo credentials private.')
