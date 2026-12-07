import React, { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { PublicProfile, ReportCategory } from '../types/zoviyo';
import { submitSafetyReport } from '../lib/chatService';

interface ReportModalProps {
  reporter: PublicProfile;
  target: {
    reportedUserId: string;
    reportedUserName: string;
    chatId: string;
    messageId: string;
    evidenceText: string;
  };
  onClose: () => void;
  onSubmitted: () => void;
}

const CATEGORIES: { id: ReportCategory; label: string }[] = [
  { id: 'illegal_activity', label: 'Illegal Activity (Urgent Owner Review)' },
  { id: 'scam_fraud', label: 'Scam or Financial Fraud' },
  { id: 'harassment', label: 'Harassment or Threats' },
  { id: 'malware_phishing', label: 'Malware / Phishing Link' },
  { id: 'other', label: 'Other Policy Violation' },
];

export const ReportModal: React.FC<ReportModalProps> = ({
  reporter,
  target,
  onClose,
  onSubmitted,
}) => {
  const [category, setCategory] = useState<ReportCategory>('illegal_activity');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError('Please provide a short reason (at least 3 characters).');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await submitSafetyReport({
        reporter,
        reportedUserId: target.reportedUserId,
        reportedUserName: target.reportedUserName,
        chatId: target.chatId,
        messageId: target.messageId,
        category,
        reason,
        evidenceText: target.evidenceText,
      });
      onSubmitted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit safety report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#C8233F] px-6 py-4 text-white flex items-center justify-between">
          <div className="flex items-center gap-2 font-display font-bold text-base">
            <ShieldAlert className="w-5 h-5" />
            Report Illegal Activity
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="text-xs text-[#6E6267] leading-relaxed">
            Reporting <strong className="text-[#1D1719]">{target.reportedUserName}</strong> directly to the Zoviyo Owner. The decrypted evidence below will be securely forwarded so the Owner can delete the content and warn or suspend the account.
          </div>

          {target.evidenceText && (
            <div className="rounded-xl bg-[#FAF8F7] border border-[#ECE5E2] p-3 text-xs text-[#1D1719] max-h-24 overflow-y-auto">
              "{target.evidenceText}"
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-semibold text-[#1D1719]">Violation Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ReportCategory)}
              className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3 text-sm focus:outline-none focus:border-[#C8233F]"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-[#1D1719]">Details for Owner Review</label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              required
              minLength={3}
              maxLength={500}
              placeholder="Explain what happened..."
              className="w-full rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] p-3 text-sm focus:outline-none focus:border-[#C8233F]"
            />
          </div>

          {error && <div className="text-xs text-red-600">{error}</div>}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-12 rounded-2xl bg-[#C8233F] hover:bg-[#AD1D36] text-white font-semibold text-sm cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Sending report to Owner...' : 'Submit Report to Owner'}
          </button>
        </form>
      </div>
    </div>
  );
};
