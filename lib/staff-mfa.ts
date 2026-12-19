import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { prisma } from '@/lib/prisma';

type Factor = {
  encrypted_secret: string;
  pending_until: Date | null;
  blocked_until: Date | null;
  last_step: bigint;
};

function key() {
  const secret = process.env.SIFEX_MFA_SECRET || process.env.SIFEX_JWT_SECRET || process.env.AUTH_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('Missing MFA encryption key');
  return createHash('sha256').update('sifex/staff-mfa/v1:' + secret).digest();
}

function encrypt(id: string, secret: Secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(id));
  return Buffer.concat([iv, cipher.update(secret.bytes), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

function decrypt(id: string, encoded: string) {
  const bytes = Buffer.from(encoded, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(bytes.subarray(-16));
  return new Secret({ buffer: Uint8Array.from(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()])).buffer });
}

// Never return an enrolled secret. A fresh password check starts a new setup.
export async function beginMfa(id: string, email: string) {
  const secret = new Secret({ size: 20 });
  const encrypted = encrypt(id, secret);
  const changed = await prisma.$executeRaw`
    INSERT INTO staff_mfa(user_id, encrypted_secret, pending_until)
    VALUES (${id}::uuid, ${encrypted}, now() + interval '10 minutes')
    ON CONFLICT (user_id) DO UPDATE SET encrypted_secret = EXCLUDED.encrypted_secret,
      pending_until = EXCLUDED.pending_until
    WHERE staff_mfa.pending_until IS NOT NULL
      AND (staff_mfa.blocked_until IS NULL OR staff_mfa.blocked_until <= now())`;
  if (!changed) return null;
  const totp = new TOTP({ issuer: 'Sifex', label: email, secret });
  return { uri: totp.toString(), key: secret.base32 };
}

export async function verifyMfa(id: string, code: string) {
  if (!/^\d{6}$/.test(code)) return false;
  return prisma.$transaction(async tx => {
    const [factor] = await tx.$queryRaw<Factor[]>`
      SELECT encrypted_secret, pending_until, blocked_until, last_step
      FROM staff_mfa WHERE user_id = ${id}::uuid FOR UPDATE`;
    const now = Date.now();
    if (!factor || (factor.blocked_until && factor.blocked_until.getTime() > now) ||
        (factor.pending_until && factor.pending_until.getTime() <= now)) return false;
    const totp = new TOTP({ secret: decrypt(id, factor.encrypted_secret) });
    const delta = totp.validate({ token: code, timestamp: now, window: 1 });
    const step = Math.floor(now / 30000) + (delta ?? 0);
    if (delta === null || step <= Number(factor.last_step)) {
      await tx.$executeRaw`UPDATE staff_mfa SET
        failures = (failures + 1) % 5,
        blocked_until = CASE WHEN failures >= 4 THEN now() + interval '5 minutes' END
        WHERE user_id = ${id}::uuid`;
      return false;
    }
    await tx.$executeRaw`UPDATE staff_mfa SET pending_until = NULL, last_step = ${step},
      failures = 0, blocked_until = NULL WHERE user_id = ${id}::uuid`;
    return true;
  });
}

// Changing devices must never deactivate the enrolled authenticator before proof of the new one.
export async function prepareDevice(id:string,email:string,code:string){
 if(!await verifyMfa(id,code))return null
 const secret=new Secret({size:20})
 await prisma.staffMfa.update({where:{userId:id},data:{replacement:encrypt(id,secret),replaceUntil:new Date(Date.now()+600000)}})
 return new TOTP({issuer:'Sifex',label:email,secret}).toString()
}
export async function confirmDevice(id:string,code:string){
 if(!/^\d{6}$/.test(code))return false
 return prisma.$transaction(async tx=>{
 await tx.$queryRaw`SELECT user_id FROM staff_mfa WHERE user_id=${id}::uuid FOR UPDATE`
 const f=await tx.staffMfa.findUnique({where:{userId:id}})
 if(!f?.replacement||!f.replaceUntil||f.replaceUntil<=new Date()||(f.blockedUntil&&f.blockedUntil>new Date()))return false
 const now=Date.now()
 const delta=new TOTP({secret:decrypt(id,f.replacement)}).validate({token:code,timestamp:now,window:1})
 if(delta===null){
 await tx.staffMfa.update({where:{userId:id},data:{failures:(f.failures+1)%5,blockedUntil:f.failures>=4?new Date(now+300000):null}})
 return false
 }
 await tx.staffMfa.update({where:{userId:id},data:{encryptedSecret:f.replacement,replaceUntil:null,replacement:null,failures:0,blockedUntil:null,lastStep:BigInt(Math.floor(now/30000)+delta)}})
 await tx.auditLog.create({data:{userId:id,action:'CHANGE_DEVICE',entity:'StaffMfa',entityId:id}})
 return true
 })
}
