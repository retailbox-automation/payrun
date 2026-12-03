import { parseAbi, getAddress, createPublicClient, createWalletClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { assertSepolia } from './sepolia.mjs';

const transport = http('https://ethereum-sepolia-rpc.publicnode.com', { timeout: 15_000, retryCount: 1 });
export const rpc = createPublicClient({ chain: sepolia, transport });
const contract = (address, signatures) => ({ address: getAddress(address), abi: parseAbi(signatures) });
// Сигнатуры публичного интерфейса: ensdomains/contracts-v2, тег v1.0.1 (MIT).
export const registrar = contract('0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3', [
  'function isAvailable(string label) view returns (bool)',
  'function MIN_COMMITMENT_AGE() view returns (uint64)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32)', 'function commitmentAt(bytes32) view returns (uint64)',
  'error CommitmentTooNew(bytes32,uint64,uint64)', 'error CommitmentTooOld(bytes32,uint64,uint64)',
  'error ERC20InsufficientAllowance(address,uint256,uint256)', 'error ERC20InsufficientBalance(address,uint256,uint256)',
  'error EACUnauthorizedAccountRoles(uint256,uint256,address)', 'error EACCannotGrantRoles(uint256,uint256,address)',
  'error SafeERC20FailedOperation(address)', 'error NameNotAvailable(string)', 'error NotValid(string)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)',
]);
export const token = contract('0x240b0316df57887dbbe58b586508b19e633a14aa', [
  'function mint(address,uint256)', 'function approve(address,uint256) returns (bool)',
]);
export const factory = contract('0xda70306c98e97ece36f997a21368e53298572991', [
  'function deployProxy(address,uint256,bytes) returns (address)',
  'function predictProxyAddress(address,uint256) view returns (address)',
  'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)',
]);
export const ethRegistry = contract('0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4', [
  'function getSubregistry(string) view returns (address)', 'function ownerOf(uint256) view returns (address)',
]);
export const userRegistry = contract('0x9bd8a88719068d09ecee662f36c0e3856708366a', [
  'function initialize((address account,uint256 roleBitmap)[])',
  'function setParent(address,string)', 'function getParent() view returns (address,string)',
  'function register(string,address,address,address,uint256,uint64) returns (uint256)',
]);
export const permissioned = contract('0x115eb53f0c60696633855f90b138178fb40b2b2c', [
  'function initialize((address account,uint256 roleBitmap)[],bytes[])',
  'function setAddress(bytes,uint256,bytes)', 'function setData(bytes,string,bytes)', 'function setText(bytes,string,string)',
  'function grantSetterRoles(bytes,address)', 'function decodeSetter(bytes) pure returns (bytes,uint256,uint256)',
  'function hasRoles(uint256,uint256,address) view returns (bool)', 'function revokeRoles(uint256,uint256,address)',
  'function data(bytes32,string) view returns (bytes)', 'function addr(bytes32,uint256) view returns (bytes)',
  'error EACUnauthorizedAccountRoles(uint256 resource,uint256 roleBitmap,address account)',
  'event Linked(uint256 indexed recordId, bytes32 indexed node, bytes name)',
  'event AddressUpdated(uint256 indexed recordId, uint256 coinType, bytes addressBytes)',
  'event DataUpdated(uint256 indexed recordId, string indexed keyHash, string key, bytes value)',
]);
export const ur = contract('0xeeeeeeee14d718c2b47d9923deab1335e144eeee', [
  'function resolve(bytes name,bytes data) view returns (bytes,address)',
]);
export const read = (c, functionName, args = []) => rpc.readContract({ ...c, functionName, args });
export async function send(account, label, tx) {
  assertSepolia(await rpc.getChainId());
  const gas = (await rpc.estimateGas({ ...tx, account })) * 12n / 10n;
  const { baseFeePerGas } = await rpc.getBlock({ cacheTime: 0 });
  if (baseFeePerGas == null) throw new Error('На Sepolia не прочитана base fee');
  const maxPriorityFeePerGas = 1_000_000n;
  const maxFeePerGas = 3n * baseFeePerGas + maxPriorityFeePerGas;
  if (gas > 4_000_000n || gas * maxFeePerGas + (tx.value ?? 0n) > 2_000_000_000_000_000n) {
    throw new Error(`Превышен лимит тестового газа или средств: ${label}`);
  }
  const wallet = createWalletClient({ account, chain: sepolia, transport });
  const hash = await wallet.sendTransaction({ ...tx, gas, maxFeePerGas, maxPriorityFeePerGas });
  console.log(JSON.stringify({ step: label, hash, from: account.address }));
  const receipt = await rpc.waitForTransactionReceipt({ hash, timeout: 100_000 });
  if (receipt.status !== 'success') throw new Error(`Откат транзакции ${label}: ${hash}`);
  console.log(JSON.stringify({ step: label, receipt: receipt.status, block: String(receipt.blockNumber), gas: String(receipt.gasUsed) }));
  return receipt;
}
