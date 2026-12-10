import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import type { PriorityLevel, VerificationStatus } from '../types';

export function PriorityBadge({ priority }: { priority: PriorityLevel }) {
  const styles: Record<PriorityLevel, string> = {
    Critical: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
    High: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
    Medium: 'bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]',
    Low: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
  };

  const Icon =
    priority === 'Critical'
      ? AlertOctagon
      : priority === 'High'
        ? AlertTriangle
        : priority === 'Medium'
          ? Info
          : MinusCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-semibold whitespace-nowrap shrink-0 ${styles[priority]}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{priority}</span>
    </span>
  );
}

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  if (status === 'confirmed') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-[#B8DCD8] bg-[#ECF5F4] px-2 py-0.5 text-xs font-medium text-[#1D5E5B] whitespace-nowrap shrink-0">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Confirmed</span>
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-[#E2E6E2] bg-[#F4F5F3] px-2 py-0.5 text-xs font-medium text-[#5C6462] whitespace-nowrap shrink-0">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Rejected</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded border border-[#E5DEC9] bg-[#FAF7EE] px-2 py-0.5 text-xs font-medium text-[#7C5A16] whitespace-nowrap shrink-0">
      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Pending Review</span>
    </span>
  );
}
