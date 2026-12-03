import assert from 'node:assert/strict';
import {Client,Hbar,PrivateKey,TokenAssociateTransaction} from '@hiero-ledger/sdk';
import {privateKeyToAccount} from 'viem/accounts';
const secret=process.env.HEDERA_TESTNET_PAYEE_DESIGN_ECDSA_PRIVATE_KEY;
assert.equal(privateKeyToAccount(secret).address.toLowerCase(),'0xe6838351700f73db143dfa6bb66b14200907b9d5');
const client=Client.forTestnet().setRequestTimeout(15000).setMaxAttempts(3).setOperator('0.0.11713646',PrivateKey.fromStringECDSA(secret.slice(2)));
assert.equal(String(client.ledgerId),'testnet');
try {
  const tx=await new TokenAssociateTransaction().setAccountId('0.0.11713646').setTokenIds(['0.0.5449']).setMaxTransactionFee(Hbar.fromTinybars(100_000_000)).execute(client);
  console.log(tx.transactionId.toString());
  assert.equal((await tx.getReceipt(client)).status.toString(),'SUCCESS');
} catch(e) {console.error(e.name,e.status?.toString()??'ошибка тестовой ассоциации');process.exitCode=1;}
finally {client.close();}
