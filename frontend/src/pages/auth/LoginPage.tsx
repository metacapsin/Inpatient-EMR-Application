import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { toast } from '@/lib/toast';
import { Mail, Lock, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { loginUser, verifyMfaCode } from '../../store/authSlice';
import type { AppDispatch, IRootState } from '../../store';
import { landingRouteForRole } from '../../auth/permissions';
import api from '../../services/api';
import AuthCard from '../../components/auth/AuthCard';
import AuthInputField from '../../components/auth/AuthInputField';
import AuthButton from '../../components/auth/AuthButton';
import loginIllustration from '../../assets/images/login-02.png';
import logoLight from '../../assets/images/codavia-logo.svg';
import logoDark from '../../assets/images/codavia-logo_dark.svg';

const schema = yup.object({
  email: yup.string().email('Enter a valid email').required('Email is required'),
  password: yup.string().required('Password is required'),
  rememberMe: yup.boolean().default(false),
});

type FormValues = yup.InferType<typeof schema>;

const isTokenValid = (t: string | null): boolean => {
  if (!t) return false;
  try {
    const parts = t.split('.');
    if (parts.length !== 3) return false;
    const payload = JSON.parse(atob(parts[1]));
    return Boolean(payload.exp && payload.exp > Date.now() / 1000);
  } catch {
    return false;
  }
};

/** Provider-style login card: width, radius, padding, border, shadow (Sign in button unchanged). */
const loginCardClassName =
  'w-full max-w-[420px] rounded-xl border border-slate-200/80 bg-white p-8 sm:p-9 ' +
  'shadow-[0_1px_2px_rgba(15,23,42,0.05),0_4px_12px_rgba(15,23,42,0.06),0_16px_40px_-12px_rgba(15,23,42,0.08)]';

/** Shared post-login redirect: brand-new tenants land in onboarding until their admin finishes setup;
 *  everyone else lands on their role's home route (profile `landingRoute`, RBAC Phase A). */
async function redirectAfterLogin(role: string | null, landingRoute: string | null | undefined, navigate: ReturnType<typeof useNavigate>) {
  if (role === 'admin') {
    try {
      const tenant = (await api.get('/tenants/current')).data.data;
      if (tenant?.onboardingStatus && tenant.onboardingStatus !== 'complete') {
        navigate('/app/onboarding', { replace: true });
        return;
      }
    } catch {
      // If the check fails, fall through to the normal landing redirect.
    }
  }
  navigate(landingRoute || landingRouteForRole(role), { replace: true });
}

const LoginPage = () => {
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();
  const token = useSelector((s: IRootState) => s.auth.token);
  const authLoading = useSelector((s: IRootState) => s.auth.loading);
  const mfaChallenge = useSelector((s: IRootState) => s.auth.mfaChallenge);
  const [showPassword, setShowPassword] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: yupResolver(schema),
    defaultValues: {
      email: typeof localStorage !== 'undefined' ? localStorage.getItem('rememberedEmail') || '' : '',
      password: '',
      rememberMe: typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('rememberedEmail')),
    },
  });

  const landingRoute = useSelector((s: IRootState) => s.auth.landingRoute);
  const storedRole = useSelector((s: IRootState) => s.auth.role);
  useEffect(() => {
    if (isTokenValid(token)) {
      navigate(landingRoute || landingRouteForRole(storedRole), { replace: true });
    }
  }, [token, navigate, landingRoute, storedRole]);

  const onSubmit = async (values: FormValues) => {
    const toastId = 'login';
    toast.loading('Signing in…', { id: toastId });
    try {
      if (values.rememberMe) {
        localStorage.setItem('rememberedEmail', values.email.trim());
      } else {
        localStorage.removeItem('rememberedEmail');
      }
      const result = await dispatch(loginUser({ email: values.email.trim(), password: values.password })).unwrap();
      if (result.mfaRequired) {
        setLoginEmail(values.email.trim());
        toast.dismiss(toastId);
        return;
      }
      toast.success('Welcome back', { id: toastId });
      await redirectAfterLogin(result.role, (result as { landingRoute?: string | null }).landingRoute, navigate);
    } catch (err: unknown) {
      const message =
        typeof err === 'string'
          ? err
          : err && typeof err === 'object' && 'message' in err && typeof (err as { message: string }).message === 'string'
            ? (err as { message: string }).message
            : 'Sign in failed. Check your credentials.';
      toast.error(message, { id: toastId, duration: 5000 });
    }
  };

  const onSubmitMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    const toastId = 'mfa';
    toast.loading('Verifying…', { id: toastId });
    try {
      const result = await dispatch(
        verifyMfaCode(
          useBackupCode
            ? { email: loginEmail, mfaToken: mfaChallenge.mfaToken, backupCode: mfaCode.trim() }
            : { email: loginEmail, mfaToken: mfaChallenge.mfaToken, code: mfaCode.trim() },
        ),
      ).unwrap();
      toast.success('Welcome back', { id: toastId });
      await redirectAfterLogin(result.role, (result as { landingRoute?: string | null }).landingRoute, navigate);
    } catch (err: unknown) {
      const message = typeof err === 'string' ? err : 'Invalid code';
      toast.error(message, { id: toastId, duration: 5000 });
    }
  };

  const busy = isSubmitting || authLoading;

  return (
    <div className="grid min-h-screen grid-cols-1 lg:grid-cols-2 font-inter">

  {/* LEFT PANEL */}
  <aside className="relative hidden lg:flex min-h-screen overflow-hidden">

{/* Solid Background + Right Curve */}
<div className="absolute inset-0 bg-[#97704f] rounded-r-[65px]" />

{/* Illustration */}
<img
  src={loginIllustration}
  alt=""
  className="absolute bottom-0 left-0 max-w-[110%] h-auto object-contain"
/>

</aside>

  {/* MOBILE */}
  <div className="relative flex min-h-[160px] items-end justify-center overflow-hidden lg:hidden">
    <div className="absolute inset-0 bg-[#97704f]" />
    <img
      src={loginIllustration}
      alt=""
      className="relative z-10 h-[120px] object-contain"
    />
  </div>

  {/* RIGHT PANEL */}
  <main className="flex items-center justify-center bg-[linear-gradient(165deg,#f4efeb_0%,#ffffff_42%,#f7f4f1_100%)] px-6">

    <div className="w-full max-w-[520px]">

      <div className="bg-white rounded-2xl p-10 border border-[#97704f]/15 shadow-[0_30px_60px_rgba(151,112,79,0.14)]">

        {/* LOGO */}
        <div className="mb-4 flex justify-center">
          <img src={logoLight} alt="Codavia Health" className="h-14 object-contain dark:hidden" />
          <img src={logoDark} alt="Codavia Health" className="hidden h-14 object-contain dark:block" />
        </div>

        {/* FORM */}
        {mfaChallenge ? (
          <form onSubmit={onSubmitMfa} className="space-y-5">
            <div className="flex items-center gap-2 text-sm text-slate-600">
              <ShieldCheck className="h-4 w-4 text-[#97704f]" />
              {useBackupCode ? 'Enter one of your backup codes.' : 'Enter the 6-digit code from your authenticator app.'}
            </div>

            <AuthInputField
              label={useBackupCode ? 'Backup code' : 'Authentication code'}
              type="text"
              autoComplete="one-time-code"
              placeholder={useBackupCode ? 'XXXXX-XXXXX' : '123456'}
              icon={<ShieldCheck className="h-[18px] w-[18px]" />}
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              autoFocus
            />

            <button
              type="button"
              onClick={() => {
                setUseBackupCode((v) => !v);
                setMfaCode('');
              }}
              className="text-xs text-[#97704f] hover:underline"
            >
              {useBackupCode ? 'Use your authenticator app instead' : "Lost your device? Use a backup code"}
            </button>

            <button
              type="submit"
              disabled={authLoading || !mfaCode.trim()}
              className="w-full rounded-lg py-2.5 text-white font-medium
  bg-gradient-to-r from-[#714e30] to-[#97704f]
  shadow-md hover:opacity-90 transition disabled:opacity-60"
            >
              {authLoading ? 'Verifying…' : 'Verify'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">

            <AuthInputField
              label="Email"
              type="email"
              autoComplete="email"
              placeholder="name@organization.org"
              icon={<Mail className="h-[18px] w-[18px]" />}
              error={errors.email?.message}
              {...register('email')}
            />

            <AuthInputField
              label="Password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Enter your password"
              icon={<Lock className="h-[18px] w-[18px]" />}
              error={errors.password?.message}
              suffix={
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              }
              {...register('password')}
            />

            {/* REMEMBER */}
            <div className="flex items-center justify-between text-sm">
              <label className="flex items-center gap-2 text-slate-600">
                <input type="checkbox" {...register('rememberMe')} />
                Remember me
              </label>

              <Link to="/forgot-password" className=" hover:underline">
                Forgot password?
              </Link>
            </div>

            {/* BUTTON */}
            <button
  type="submit"
  disabled={busy}
  className="w-full rounded-lg py-2.5 text-white font-medium
  bg-gradient-to-r from-[#714e30] to-[#97704f]
  shadow-md hover:opacity-90 transition"
>
  {busy ? 'Signing in...' : 'Login'}
</button>

          </form>
        )}

        <p className="mt-6 text-center text-xs text-slate-400">
          Platform administrator?{' '}
          <Link to="/platform/login" className="font-medium text-[#97704f] hover:underline">
            Sign in to the Super Admin Console
          </Link>
        </p>

      </div>
    </div>

  </main>

</div>
  );
};

export default LoginPage;
