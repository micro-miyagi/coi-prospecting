import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, LoaderCircle, PauseCircle, PlayCircle, RotateCcw } from 'lucide-react';
import {
  getGetStageOneGmailSendQueueQueryKey,
  useGetStageOneGmailSendQueue,
  usePauseStageOneGmailSendQueue,
  useResumeStageOneGmailSendQueue,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Link } from 'wouter';

export function AutomaticEngineControl() {
  const queryClient = useQueryClient();
  const queueQuery = useGetStageOneGmailSendQueue({
    query: {
      queryKey: getGetStageOneGmailSendQueueQueryKey(),
      refetchInterval: 15_000,
      refetchIntervalInBackground: true,
    },
  });
  const pauseMutation = usePauseStageOneGmailSendQueue();
  const startMutation = useResumeStageOneGmailSendQueue();
  const queue = queueQuery.data;
  const changingState = pauseMutation.isPending || startMutation.isPending;

  const reconcile = async () => {
    await queryClient.invalidateQueries({
      queryKey: getGetStageOneGmailSendQueueQueryKey(),
    });
    await queueQuery.refetch();
    pauseMutation.reset();
    startMutation.reset();
  };

  const pause = () => {
    pauseMutation.mutate(
      { data: { confirmed: true } },
      { onSettled: () => { void reconcile(); } },
    );
  };

  const start = () => {
    startMutation.mutate(
      { data: { confirmed: true } },
      { onSettled: () => { void reconcile(); } },
    );
  };

  if (queueQuery.isLoading) {
    return (
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-[16px]" data-testid="automatic-engine-control">
        <div className="flex items-center gap-2 text-sm text-[#666666]" role="status">
          <LoaderCircle size={16} className="animate-spin" />
          Checking actual engine state…
        </div>
      </section>
    );
  }

  if (queueQuery.isError || !queue) {
    return (
      <section className="rounded-[6px] border border-destructive/30 bg-destructive/5 p-[16px]" data-testid="automatic-engine-control">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm font-semibold text-destructive" data-testid="engine-state-unavailable">Engine state unavailable</p>
            <p className="mt-1 text-sm text-[#666666]">Automatic processing is not shown as healthy until its persisted state can be loaded.</p>
          </div>
          <Button variant="outline" size="sm" className="gap-2" onClick={() => queueQuery.refetch()} data-testid="button-retry-engine-state">
            <RotateCcw size={14} /> Retry
          </Button>
        </div>
      </section>
    );
  }

  const paused = queue.settings.paused;
  const hasFailures = queue.counts.automaticFailed > 0;
  const mutationFailed = pauseMutation.isError || startMutation.isError;

  return (
    <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-[16px]" data-testid="automatic-engine-control">
      <div className="flex flex-col justify-between gap-5 md:flex-row md:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Automatic engine</h2>
            {paused ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#CCCCCC] bg-[#F5F5F5] px-2.5 py-1 text-xs font-semibold text-[#444444]" data-testid="engine-state-paused">
                <PauseCircle size={14} /> Paused
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B9D8C2] bg-[#F1F8F3] px-2.5 py-1 text-xs font-semibold text-[#205C32]" data-testid="engine-state-running">
                <PlayCircle size={14} /> Running
              </span>
            )}
          </div>
          <p className="mt-2 max-w-3xl text-sm text-[#444444]">
            {paused
              ? 'No new automatic work starts. Work already underway can finish.'
              : 'The existing pipeline can create and send eligible requests, check replies, process returned files, and build Risk Profiles day and night, every day.'}
          </p>
          {hasFailures && (
            <p className="mt-2 flex items-center gap-2 text-sm font-medium text-destructive" data-testid="engine-worker-failure">
              <AlertTriangle size={16} />
              {queue.counts.automaticFailed} automatic {queue.counts.automaticFailed === 1 ? 'job has' : 'jobs have'} failed.
              <Link href="/review-items" className="underline underline-offset-4">Open Review Queue</Link>
            </p>
          )}
          {mutationFailed && (
            <p className="mt-2 text-sm font-medium text-destructive" role="alert">
              The control request did not confirm its outcome. Reloading the persisted engine state…
            </p>
          )}
        </div>

        {paused ? (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button className="shrink-0 gap-2" disabled={changingState} data-testid="button-start-engine">
                <PlayCircle size={16} /> Start engine
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent data-testid="dialog-start-engine">
              <AlertDialogHeader>
                <AlertDialogTitle>Start automatic engine?</AlertDialogTitle>
                <AlertDialogDescription>
                  Starting enables the existing automatic pipeline. It can create and send eligible requests, check replies, receive and process files, and build Risk Profiles without repeated approval for each normal step. Eligible queued requests can send any day and hour, subject to the Gmail daily limit, minimum spacing, authorization, duplicate prevention, and exception review safeguards.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={start} disabled={changingState} data-testid="button-confirm-start-engine">
                  {startMutation.isPending && <LoaderCircle size={14} className="mr-2 animate-spin" />}
                  Start engine
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          <Button variant="outline" className="shrink-0 gap-2" onClick={pause} disabled={changingState} data-testid="button-pause-engine">
            {pauseMutation.isPending ? <LoaderCircle size={16} className="animate-spin" /> : <PauseCircle size={16} />}
            Pause engine
          </Button>
        )}
      </div>
    </section>
  );
}