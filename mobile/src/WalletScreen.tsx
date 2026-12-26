import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import RazorpayCheckout from 'react-native-razorpay';
import { fetch } from 'expo/fetch';

type WalletUser = {
  walletId: string;
  kind: 'student';
  institutionCode: string;
  departmentCode: string;
  studentId: string;
  studentName: string;
  parentPhone: string;
  balancePaise: number;
  currency: 'INR';
};
type WalletTransaction = {
  id: string;
  kind: string;
  amountPaise: number;
  balanceAfterPaise: number;
  status: string;
  createdAt: string;
};
type WalletTopup = {
  id: string;
  orderId: string | null;
  amountPaise: number;
  currency: string;
  status: string;
  keyId: string;
};
type WalletProfile = {
  user: WalletUser;
  limits: { minTopupPaise: number; maxTopupPaise: number; maxBalancePaise: number };
  transactions: WalletTransaction[];
  pendingTopup: WalletTopup | null;
};
type PendingVerification = { topupId: string; paymentId: string; signature: string };

const tokenKey = 'prinscax-wallet-token';

class WalletApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'WalletApiError';
  }
}

function walletApiBase() {
  const configured = process.env.EXPO_PUBLIC_WALLET_API_URL?.trim();
  if (!configured) throw new Error('Wallet service URL is not configured in this app build.');
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error('Wallet service URL is invalid.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Wallet service must use its public HTTPS origin.');
  }
  return url.origin;
}

function messageFor(error: string) {
  const messages: Record<string, string> = {
    'student-record-not-found': 'The institution, department, and student ID were not found or are inactive.',
    'student-already-activated': 'This student account has already been activated. Use Login.',
    'student-account-not-found': 'No activated student account was found.',
    'student-password-invalid': 'The account password is incorrect.',
    'invalid-student-registration': 'Check the details, password, and six-digit print PIN.',
    'wallet-topups-disabled': 'Wallet loading is not enabled yet.',
    'wallet-funding-unavailable': 'Wallet loading is temporarily unavailable.',
    'wallet-payment-signature-invalid': 'Razorpay could not verify this payment. No wallet credit was made.',
    'wallet-payment-mismatch': 'The payment details do not match this wallet top-up.',
    'wallet-topup-pending': 'A wallet top-up is already pending.',
    'wallet-balance-limit': 'This top-up would exceed the wallet balance limit.',
  };
  return messages[error] || `Wallet request failed: ${error || 'unknown-error'}.`;
}

async function walletRequest<T>(path: string, token?: string, body?: unknown): Promise<T> {
  const response = await fetch(`${walletApiBase()}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    credentials: 'omit',
    redirect: 'error',
  });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
      ? data.error : '';
    throw new WalletApiError(messageFor(error), response.status);
  }
  return data as T;
}

function formatMoney(paise: number) {
  return `INR ${(paise / 100).toFixed(2)}`;
}

function Button({ title, onPress, disabled = false, secondary = false }: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.button, secondary && styles.secondary, disabled && styles.disabled]}>
    <Text style={secondary ? styles.secondaryText : styles.buttonText}>{title}</Text>
  </Pressable>;
}

export default function WalletScreen({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState('');
  const [profile, setProfile] = useState<WalletProfile | null>(null);
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [institutionCode, setInstitutionCode] = useState('');
  const [departmentCode, setDepartmentCode] = useState('');
  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [printPin, setPrintPin] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [studentName, setStudentName] = useState('');
  const [identityVerified, setIdentityVerified] = useState(false);
  const [topupAmount, setTopupAmount] = useState('');
  const [pendingVerification, setPendingVerification] = useState<PendingVerification | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadProfile = async (sessionToken: string) => {
    const data = await walletRequest<WalletProfile>('/api/wallet/me', sessionToken);
    if (!data.user || data.user.kind !== 'student' || !Number.isSafeInteger(data.user.balancePaise)
      || !Array.isArray(data.transactions) || !data.limits) {
      throw new Error('The wallet service returned an invalid student account response.');
    }
    setProfile(data);
  };

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(tokenKey).then(async (savedToken) => {
      if (!savedToken) return;
      try {
        await loadProfile(savedToken);
        if (active) setToken(savedToken);
      } catch (caught) {
        if (caught instanceof WalletApiError && caught.status === 401) {
          await SecureStore.deleteItemAsync(tokenKey);
          return;
        }
        if (active) {
          setToken(savedToken);
          setError(caught instanceof Error ? caught.message : 'Could not load the saved wallet session.');
        }
      }
    }).catch(() => {
      if (active) setError('Could not access secure wallet sign-in storage.');
    });
    return () => { active = false; };
  }, []);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Wallet request failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const saveSession = async (sessionToken: string) => {
    await SecureStore.setItemAsync(tokenKey, sessionToken);
    setToken(sessionToken);
    await loadProfile(sessionToken);
  };

  const verifyIdentity = () => void run(async () => {
    const identity = {
      institutionCode: institutionCode.trim().toUpperCase(),
      departmentCode: departmentCode.trim().toUpperCase(),
      studentId: studentId.trim().toUpperCase(),
    };
    const result = await walletRequest<{ available: boolean; activated: boolean; studentName: string }>(
      '/api/wallet/student/verify', undefined, identity,
    );
    if (!result.available) throw new Error('The student record was not found.');
    if (result.activated) throw new Error('This student account is already activated. Choose Login.');
    setInstitutionCode(identity.institutionCode);
    setDepartmentCode(identity.departmentCode);
    setStudentId(identity.studentId);
    setStudentName(result.studentName);
    setIdentityVerified(true);
    setMessage(`Student found: ${result.studentName}. Create your account password and print PIN.`);
  });

  const register = () => void run(async () => {
    if (!identityVerified) throw new Error('Verify the student identity first.');
    if (password.length < 8 || password !== confirmPassword) throw new Error('Use an eight-character password and confirm it exactly.');
    if (!/^\d{6}$/.test(printPin)) throw new Error('Create a six-digit print PIN.');
    const result = await walletRequest<{ token: string }>('/api/wallet/student/register', undefined, {
      institutionCode,
      departmentCode,
      studentId,
      password,
      confirmPassword,
      pin: printPin,
      parentPhone,
    });
    await saveSession(result.token);
    setPassword('');
    setConfirmPassword('');
    setPrintPin('');
    setMessage('Student wallet activated.');
  });

  const login = () => void run(async () => {
    const result = await walletRequest<{ token: string }>('/api/wallet/student/login', undefined, {
      studentId: studentId.trim().toUpperCase(),
      password,
    });
    await saveSession(result.token);
    setPassword('');
    setMessage('Signed in to your student wallet.');
  });

  const checkoutTopup = async (order: WalletTopup) => {
    if (!token || !order.orderId || order.currency !== 'INR' || !order.keyId) {
      throw new Error('Razorpay wallet loading is not ready on the server.');
    }
    const checkout = await RazorpayCheckout.open({
      key: order.keyId,
      amount: String(order.amountPaise),
      currency: 'INR',
      name: 'PrinScaX Student Wallet',
      description: 'Wallet top-up',
      order_id: order.orderId,
      theme: { color: '#176b50' },
    });
    if (!checkout.razorpay_payment_id || !checkout.razorpay_signature) {
      throw new Error('Razorpay did not return verifiable payment details. The wallet was not credited.');
    }
    const verification = {
      topupId: order.id,
      paymentId: checkout.razorpay_payment_id,
      signature: checkout.razorpay_signature,
    };
    setPendingVerification(verification);
    const result = await walletRequest<{ status: string }>(
      `/api/wallet/topups/${encodeURIComponent(order.id)}/verify`, token,
      { paymentId: verification.paymentId, signature: verification.signature },
    );
    if (result.status !== 'paid') {
      await loadProfile(token);
      setMessage('The top-up is still awaiting server confirmation.');
      return;
    }
    setPendingVerification(null);
    await loadProfile(token);
    setMessage('Payment verified. Your wallet balance has been updated.');
  };

  const topup = () => void run(async () => {
    if (!profile || !token) throw new Error('Sign in before loading your wallet.');
    if (!/^\d+(\.\d{1,2})?$/.test(topupAmount)) throw new Error('Enter a valid amount with up to two decimal places.');
    const amountPaise = Math.round(Number(topupAmount) * 100);
    const order = await walletRequest<WalletTopup>('/api/wallet/topups', token, { amountPaise });
    await checkoutTopup(order);
    setTopupAmount('');
  });

  const logout = () => void run(async () => {
    if (token) {
      try {
        await walletRequest('/api/wallet/auth/logout', token, {});
      } finally {
        await SecureStore.deleteItemAsync(tokenKey);
      }
    }
    setToken('');
    setProfile(null);
    setMessage('Signed out.');
  });

  return <View style={styles.content}>
    <Text style={styles.brand}>PrinScaX Student Wallet</Text>
    <Text style={styles.badge}>STUDENT ACCOUNT · PRINTING ONLY</Text>
    {profile ? <>
      <View style={styles.balanceCard}>
        <Text style={styles.label}>AVAILABLE BALANCE</Text>
        <Text style={styles.balance}>{formatMoney(profile.user.balancePaise)}</Text>
        <Text style={styles.walletId}>Wallet ID · {profile.user.walletId}</Text>
        <Text style={styles.maskedPhone}>{profile.user.studentName} · {profile.user.studentId}</Text>
        <Text style={styles.maskedPhone}>{profile.user.institutionCode} · {profile.user.departmentCode}</Text>
      </View>
      <Text style={styles.sectionTitle}>Add money</Text>
      <Text style={styles.description}>Minimum {formatMoney(profile.limits.minTopupPaise)} · maximum {formatMoney(profile.limits.maxTopupPaise)} per top-up.</Text>
      <TextInput accessibilityLabel="Top-up amount in INR" style={styles.input} keyboardType="decimal-pad"
        value={topupAmount} onChangeText={setTopupAmount} placeholder="Amount in INR" editable={!busy} />
      <Button title={busy ? 'Please wait…' : 'Continue with Razorpay'} disabled={busy || !topupAmount} onPress={topup} />
      {profile.pendingTopup && <Text style={styles.notice}>A top-up is pending. Complete or verify it before creating another.</Text>}
      {pendingVerification && <Text style={styles.notice}>Payment details returned, but the server has not confirmed the credit yet.</Text>}
      <Text style={styles.sectionTitle}>Recent wallet activity</Text>
      {profile.transactions.length ? profile.transactions.map((transaction) => <View key={transaction.id} style={styles.transaction}>
        <View style={styles.transactionInfo}>
          <Text style={styles.transactionTitle}>{transaction.kind.replace(/_/g, ' ')}</Text>
          <Text style={styles.transactionDate}>{new Date(transaction.createdAt).toLocaleString()} · {transaction.status}</Text>
        </View>
        <Text style={styles.transactionAmount}>{transaction.kind === 'print_debit' ? '−' : '+'}{formatMoney(transaction.amountPaise)}</Text>
      </View>) : <Text style={styles.notice}>No wallet transactions yet.</Text>}
      <Button title="Sign out" secondary disabled={busy} onPress={logout} />
    </> : token ? <>
      <Text style={styles.sectionTitle}>Wallet service unavailable</Text>
      <Text style={styles.description}>Your sign-in is saved securely on this device. Reconnect to load your account.</Text>
      <Button title={busy ? 'Connecting…' : 'Retry wallet connection'} disabled={busy}
        onPress={() => void run(async () => { await loadProfile(token); })} />
      <Button title="Sign out" secondary disabled={busy} onPress={logout} />
    </> : <>
      <View style={styles.modeButtons}>
        <Pressable accessibilityRole="button" onPress={() => { setMode('register'); setError(''); setIdentityVerified(false); }}
          style={[styles.modeButton, mode === 'register' && styles.modeActive]}>
          <Text style={mode === 'register' ? styles.modeTextActive : styles.modeText}>Register</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => { setMode('login'); setError(''); setIdentityVerified(false); }}
          style={[styles.modeButton, mode === 'login' && styles.modeActive]}>
          <Text style={mode === 'login' ? styles.modeTextActive : styles.modeText}>Login</Text>
        </Pressable>
      </View>
      <Text style={styles.sectionTitle}>{mode === 'register' ? 'Activate your student wallet' : 'Sign in to your student wallet'}</Text>
      <TextInput accessibilityLabel="Student ID" style={styles.input} autoCapitalize="characters"
        value={studentId} onChangeText={setStudentId} placeholder="Student ID" editable={!busy} />
      {mode === 'register' && <>
        <TextInput accessibilityLabel="Institution code" style={styles.input} autoCapitalize="characters"
          value={institutionCode} onChangeText={setInstitutionCode} placeholder="Institution code" editable={!busy} />
        <TextInput accessibilityLabel="Department code" style={styles.input} autoCapitalize="characters"
          value={departmentCode} onChangeText={setDepartmentCode} placeholder="Department / class code" editable={!busy} />
      </>}
      {mode === 'register' && !identityVerified && <Button title="Verify student details" disabled={busy} onPress={verifyIdentity} />}
      {mode === 'register' && identityVerified && <>
        <Text style={styles.notice}>Verified student: {studentName}</Text>
        <TextInput accessibilityLabel="Create account password" style={styles.input} secureTextEntry
          value={password} onChangeText={setPassword} placeholder="Create account password" editable={!busy} />
        <TextInput accessibilityLabel="Confirm account password" style={styles.input} secureTextEntry
          value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Confirm account password" editable={!busy} />
        <TextInput accessibilityLabel="Create six-digit print PIN" style={styles.input} keyboardType="number-pad"
          secureTextEntry maxLength={6} value={printPin}
          onChangeText={(value) => setPrintPin(value.replace(/\D/g, '').slice(0, 6))}
          placeholder="Create six-digit print PIN" editable={!busy} />
        <TextInput accessibilityLabel="Parent mobile number" style={styles.input} keyboardType="phone-pad"
          maxLength={10} value={parentPhone}
          onChangeText={(value) => setParentPhone(value.replace(/\D/g, '').slice(0, 10))}
          placeholder="Parent mobile (optional)" editable={!busy} />
        <Button title={busy ? 'Activating…' : 'Create student wallet'} disabled={busy} onPress={register} />
      </>}
      {mode === 'login' && <>
        <TextInput accessibilityLabel="Account password" style={styles.input} secureTextEntry
          value={password} onChangeText={setPassword} placeholder="Account password" editable={!busy} />
        <Button title={busy ? 'Signing in…' : 'Login'} disabled={busy} onPress={login} />
      </>}
    </>}
    <Button title="Back to PrinScaX" secondary disabled={busy} onPress={onClose} />
    {busy && <ActivityIndicator size="large" color="#176b50" />}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {!!message && <Text style={styles.success}>{message}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, paddingTop: 64, gap: 14 },
  brand: { fontSize: 28, fontWeight: '800', color: '#164b39' },
  badge: { fontWeight: '700', fontSize: 12, color: '#80511f' },
  sectionTitle: { fontSize: 19, fontWeight: '700', color: '#173d32', marginTop: 10 },
  description: { fontSize: 15, lineHeight: 23, color: '#53685e' },
  button: { backgroundColor: '#176b50', padding: 15, borderRadius: 10, alignItems: 'center' },
  secondary: { backgroundColor: '#e1ede5' },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  secondaryText: { color: '#176b50', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  input: { borderWidth: 1, borderColor: '#c4d2c8', borderRadius: 10, backgroundColor: '#fff', padding: 14, fontSize: 16, color: '#173d32' },
  modeButtons: { flexDirection: 'row', backgroundColor: '#e1ede5', padding: 4, borderRadius: 10 },
  modeButton: { flex: 1, alignItems: 'center', padding: 12, borderRadius: 8 },
  modeActive: { backgroundColor: '#176b50' },
  modeText: { color: '#176b50', fontWeight: '700' },
  modeTextActive: { color: '#fff', fontWeight: '700' },
  balanceCard: { backgroundColor: '#176b50', borderRadius: 14, padding: 20, gap: 8 },
  label: { color: '#d8efe0', fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  balance: { color: '#fff', fontSize: 32, fontWeight: '800' },
  walletId: { color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 8 },
  maskedPhone: { color: '#d8efe0', fontSize: 14 },
  notice: { color: '#53685e', fontSize: 14, lineHeight: 21 },
  transaction: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fff', borderRadius: 10, padding: 14, gap: 12 },
  transactionInfo: { flex: 1, gap: 4 },
  transactionTitle: { color: '#173d32', fontSize: 14, fontWeight: '700', textTransform: 'capitalize' },
  transactionDate: { color: '#53685e', fontSize: 12 },
  transactionAmount: { color: '#176b50', fontWeight: '700' },
  error: { color: '#a32e27', fontSize: 14 },
  success: { color: '#176b50', fontSize: 14 },
});
