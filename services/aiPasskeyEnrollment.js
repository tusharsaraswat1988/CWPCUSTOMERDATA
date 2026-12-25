'use strict';
const {generateRegistrationOptions,verifyRegistrationResponse}=require('@simplewebauthn/server');
const {relyingParty}=require('./aiPasskeyVerifier');
const {challengeHash,equalDigest}=require('./aiApprovalPolicy');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Internal cryptographic helpers. No enrollment authorization is granted here.
// A separately verified owner enrollment grant must precede any persistence.
async function registrationOptions({origin,ownerId,challenge,existingIds=[]}){
 const rp=relyingParty(origin);
 if(typeof ownerId!=='string'||!UUID.test(ownerId))throw new Error('Invalid owner');
 challengeHash(challenge);
 return generateRegistrationOptions({rpName:'CWP Owner Security',rpID:rp.rpID,userName:ownerId,userID:Buffer.from(ownerId),userDisplayName:'CWP Owner',challenge:Buffer.from(challenge,'base64url'),timeout:60000,attestationType:'none',authenticatorSelection:{residentKey:'preferred',userVerification:'required'},excludeCredentials:existingIds.map(id=>({id}))});
}
async function verifyEnrollment({origin,response,challenge,storedChallengeHash}){
 const rp=relyingParty(origin);
 if(!equalDigest(challengeHash(challenge),storedChallengeHash))throw new Error('Enrollment challenge mismatch');
 const result=await verifyRegistrationResponse({response,expectedChallenge:challenge,expectedOrigin:rp.origin,expectedRPID:rp.rpID,requireUserPresence:true,requireUserVerification:true});
 if(!result.verified||!result.registrationInfo.userVerified)throw new Error('Enrollment verification failed');
 const {credential,credentialDeviceType,credentialBackedUp}=result.registrationInfo;
 return {credentialId:credential.id,publicKey:Buffer.from(credential.publicKey),counter:credential.counter,deviceType:credentialDeviceType,backedUp:credentialBackedUp};
}
module.exports={registrationOptions,verifyEnrollment};
