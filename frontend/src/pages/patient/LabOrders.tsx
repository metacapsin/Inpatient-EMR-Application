import React, { useState, useEffect, useCallback } from 'react';
import { toast } from '@/lib/toast';
import { patientDataAPI } from '../../services/api';
import { usePatientId } from '../../hooks/usePatientId';
import { useFacesheetChartLayout } from '../../hooks/useFacesheetChartLayout';
import { format } from 'date-fns';
import { FaFlask } from 'react-icons/fa';
import IconSearch from '../../components/Icon/IconSearch';
import { usePermissions } from '../../auth/usePermissions';
import { LabOrderResultsPanel, LAB_STATUS_CLASS } from '../../components/labs/LabOrderResultsPanel';

interface LabOrder {
  _id: string;
  labOrderId?: string;
  testName?: string;
  name?: string;
  orderDate?: string;
  date?: string;
  createdAt?: string;
  status?: string;
  providerName?: string;
  notes?: string;
  [key: string]: any;
}


const FETCH_LIMIT = 500;

/** Placeholder when a value is missing (matches Preventive Screening style). */
const orDash = (v: unknown): string => {
  if (v == null) return '--';
  const s = String(v).trim();
  return s === '' ? '--' : s;
};

const LabOrders: React.FC = () => {
  const patientId = usePatientId();
  const { moduleSurfaceClass } = useFacesheetChartLayout();
  // Mirrors labs.js: nurses/lab techs collect, lab techs enter results, physicians/nurses acknowledge.
  const { can } = usePermissions();
  const canCollect = can('labs.collect');
  const canResult = can('labs.result.enter') || can('labs.result.verify');
  const canAcknowledge = can('labs.critical.acknowledge');
  const canVerify = can('labs.result.verify');
  const canUpload = can('labs.result.upload');
  const [labOrdersList, setLabOrdersList] = useState<LabOrder[]>([]);
  const [paginatedCardList, setPaginatedCardList] = useState<LabOrder[]>([]);
  const [filteredCardList, setFilteredCardList] = useState<LabOrder[]>([]);
  const [searchText, setSearchText] = useState('');
  const [loading, setLoading] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage] = useState(2);

  // AI Modal states

  const formatDate = (dateString: string): string => {
    if (!dateString) return '';
    try {
      const date = new Date(dateString);
      return format(date, 'MM/dd/yyyy');
    } catch {
      return String(dateString || '');
    }
  };

  const normalizeRecord = (item: any): LabOrder => {
    if (!item || typeof item !== 'object') {
      return { _id: 'unknown', testName: '', orderDate: '', status: '' };
    }
    
    // Extract test names from labTests array
    let testNameValue = '';
    if (item.labTests && Array.isArray(item.labTests) && item.labTests.length > 0) {
      const testNames = item.labTests
        .map((test: any) => test.name || test.testName)
        .filter(Boolean)
        .join(', ');
      testNameValue = testNames || '';
    }
    
    // Fallback to other possible fields
    if (!testNameValue) {
      testNameValue = item.testName || item.name || item.orderType || '';
    }
    
    const dateValue = item.orderDate || item.date || item.createdAt || '';
    const statusValue = item.orderStatus ?? item.status ?? '';
    const providerNameValue = item.orderingProviderName || item.providerName || '';
    const notesValue = item.officeNotes || item.notes || item.patientContactNotes || '';

    return {
      ...item,
      testName: testNameValue ? String(testNameValue).trim() : '',
      orderDate: dateValue ? formatDate(dateValue) : '',
      status: statusValue !== '' && statusValue != null ? String(statusValue).trim() : '',
      providerName: providerNameValue ? String(providerNameValue).trim() : '',
      notes: notesValue ? String(notesValue).trim() : '',
      labOrderId: item._id || item.labOrderId || item.id || '',
    };
  };

  const updatePaginatedList = useCallback((data: LabOrder[], page: number) => {
    const start = (page - 1) * rowsPerPage;
    const end = start + rowsPerPage;
    setFilteredCardList(data.slice(start, end));
  }, [rowsPerPage]);

  const getPatientLabOrders = useCallback(async () => {
    if (!patientId) {
      toast.error('Patient ID is required');
      return;
    }

    setLoading(true);
    try {
      const response = await patientDataAPI.getLabOrdersByPatient(patientId, 1, FETCH_LIMIT);

      const data = response.data?.data || response.data;
      const orders = Array.isArray(data?.orders)
        ? data.orders
        : Array.isArray(data)
          ? data
          : [];

      const formattedData = orders.map((item: any) => normalizeRecord(item));
      setLabOrdersList(formattedData);
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to fetch lab orders');
      setLabOrdersList([]);
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    getPatientLabOrders();
  }, [getPatientLabOrders]);

  useEffect(() => {
    if (!searchText || !searchText.trim()) {
      setPaginatedCardList([...labOrdersList]);
      setCurrentPage(1);
      updatePaginatedList([...labOrdersList], 1);
      return;
    }
    const search = searchText.toLowerCase().trim();
    const ok = (v: any) => v != null && v !== '' && String(v).toLowerCase().includes(search);
    const filtered = labOrdersList.filter(
      (item) =>
        ok(item.testName) ||
        ok(item.name) ||
        ok(item.orderDate) ||
        ok(item.date) ||
        ok(item.status) ||
        ok(item.orderStatus) ||
        ok(item.providerName) ||
        ok(item.orderingProviderName) ||
        ok(item.notes) ||
        ok(item.officeNotes) ||
        ok(item.patientContactNotes)
    );
    setPaginatedCardList(filtered);
    setCurrentPage(1);
    updatePaginatedList(filtered, 1);
  }, [searchText, labOrdersList, updatePaginatedList]);

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
    updatePaginatedList(paginatedCardList, page);
  };



  return (
    <div className={moduleSurfaceClass}>
        {/* Breadcrumb */}
        <div className="mb-5">
          <ul className="flex items-center gap-2 text-sm">
            <li>
              <a href="#" className="text-primary hover:underline">Patient List</a>
            </li>
            <li>/</li>
            <li className="text-gray-900 dark:text-white font-medium">Lab Orders</li>
          </ul>
        </div>

        {/* Page Header */}
        <div className="mb-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-3">
                <div className="p-2 rounded-lg bg-primary/10">
                  <FaFlask className="w-5 h-5 text-primary" />
                </div>
                <h3 className="text-xl font-semibold">Lab Orders</h3>
              </div>
              <div className="relative max-w-md">
                <input
                  type="text"
                  className="form-input pl-10"
                  aria-label="Search lab orders" placeholder="Search lab orders..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                  <IconSearch className="w-4 h-4" />
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Card View */}
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
            {loading ? (
              <div className="col-span-full flex flex-col items-center justify-center py-16 gap-3 text-gray-500">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                <span>Loading lab orders...</span>
              </div>
            ) : filteredCardList.length === 0 ? (
              <div className="col-span-full flex flex-col items-center justify-center py-16 gap-2 text-gray-500 rounded-xl border border-dashed border-white-light dark:border-dark">
                <FaFlask className="w-12 h-12 text-gray-300" />
                <p className="font-medium text-gray-600 dark:text-gray-400">
                  {labOrdersList.length === 0 ? 'No lab orders for this patient.' : 'No matching records.'}
                </p>
              </div>
            ) : (
              filteredCardList.map((labOrder) => (
                <div
                  key={labOrder._id}
                  className={`panel flex flex-col min-h-[280px] md:min-h-[300px] h-full w-full shadow-equal hover:shadow-equal-lg transition-shadow duration-200 ${
                    filteredCardList.length === 1 ? 'md:col-span-2' : 'md:col-span-1'
                  }`}
                >
                  <div className="mb-4 pb-3 border-b border-white-light dark:border-[#191e3a] shrink-0">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex-1 min-w-0">
                        <h5 className="font-semibold text-gray-900 dark:text-white truncate">
                          {orDash(labOrder.testName || labOrder.name)}
                        </h5>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                          {orDash(labOrder.orderDate)}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2 flex flex-col flex-1 min-h-0">
                    <div className="flex items-center justify-between gap-2 pt-2">
                      <span className="text-xs font-medium text-gray-500 dark:text-gray-400">Status</span>
                      {(() => {
                        const raw = String(labOrder.status || labOrder.orderStatus || '').trim();
                        if (!raw) {
                          return <span className="text-sm text-gray-500 dark:text-gray-400">--</span>;
                        }
                        return (
                          <span className="flex items-center gap-1.5">
                            <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${LAB_STATUS_CLASS[raw] ?? 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400'}`}>
                              {raw}
                            </span>
                            {labOrder.priority && labOrder.priority !== 'Routine' ? <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200">{labOrder.priority}</span> : null}
                            {Number(labOrder.criticalUnacknowledged) > 0 ? <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold bg-red-600 text-white">{labOrder.criticalUnacknowledged} critical</span> : null}
                          </span>
                        );
                      })()}
                    </div>
                    <div>
                      <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                        Provider
                      </span>
                      <p className="text-sm text-gray-900 dark:text-white mt-0.5">
                        {orDash(labOrder.providerName || labOrder.orderingProviderName)}
                      </p>
                    </div>
                    {labOrder.clinicalIndication ? (
                      <div>
                        <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">Clinical indication</span>
                        <p className="text-sm text-gray-900 dark:text-white mt-0.5">{labOrder.clinicalIndication}</p>
                      </div>
                    ) : null}
                    <div className="flex-1 min-h-0">
                      <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                        Notes
                      </span>
                      <p className="text-sm text-gray-900 dark:text-white mt-0.5 line-clamp-6">
                        {orDash(
                          labOrder.notes ?? labOrder.officeNotes ?? labOrder.patientContactNotes
                        )}
                      </p>
                    </div>
                    <div>
                      <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                        {labOrder.labTests && Array.isArray(labOrder.labTests) && labOrder.labTests.length > 0
                          ? `Tests (${labOrder.labTests.length})`
                          : 'Tests'}
                      </span>
                      <p className="text-sm text-gray-900 dark:text-white mt-0.5">
                        {(() => {
                          const tests = labOrder.labTests;
                          if (!tests || !Array.isArray(tests) || tests.length === 0) {
                            return '--';
                          }
                          const names = tests.map((test: any) => test.name || test.testName).filter(Boolean);
                          return names.length ? names.join(', ') : '--';
                        })()}
                      </p>
                    </div>
                    <LabOrderResultsPanel
                      orderId={labOrder.labOrderId || labOrder._id}
                      orderStatus={String(labOrder.orderStatus || labOrder.status || 'Ordered')}
                      labTests={Array.isArray(labOrder.labTests) ? labOrder.labTests : []}
                      accessionNumber={labOrder.accessionNumber}
                      specimenType={labOrder.specimenType}
                      collectedAt={labOrder.collectedAt}
                      canCollect={canCollect}
                      canResult={canResult}
                      canAcknowledge={canAcknowledge}
                      canVerify={canVerify}
                      canUpload={canUpload}
                      onChanged={getPatientLabOrders}
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          {paginatedCardList.length > rowsPerPage && (
            <div className="flex justify-center items-center gap-2 pt-1">
              <button
                type="button"
                className="btn btn-outline-primary"
                onClick={() => handlePageChange(currentPage - 1)}
                disabled={currentPage === 1 || loading}
              >
                Previous
              </button>
              <span className="text-sm px-4">
                Page {currentPage} of {Math.ceil(paginatedCardList.length / rowsPerPage)}
              </span>
              <button
                type="button"
                className="btn btn-outline-primary"
                onClick={() => handlePageChange(currentPage + 1)}
                disabled={currentPage >= Math.ceil(paginatedCardList.length / rowsPerPage) || loading}
              >
                Next
              </button>
            </div>
          )}
        </div>

    </div>
  );
};

export default LabOrders;
