/**
 * Health metrics API (vitals): the only part of the former "health monitoring" service with a real
 * backend (`/api/health/metrics/*`, routes/clinicalOps.js). The chronic-care dashboard, conditions,
 * daily log, alerts and provider risk-list clients were removed with their pages (BUG-04, K1) —
 * none of those endpoints exist on this backend.
 */
import api from './api';

export const healthMetricsAPI = {
    add: (data: Record<string, unknown>) => api.post('/api/health/metrics/add', data),

    getByPatient: (patientId: string) => api.get(`/api/health/metrics/patient/${patientId}`),

    getTrend: (params?: Record<string, unknown>) => api.get('/api/health/metrics/trend', { params }),

    getLatest: (params?: Record<string, unknown>) => api.get('/api/health/metrics/latest', { params }),
};

export default { metrics: healthMetricsAPI };
