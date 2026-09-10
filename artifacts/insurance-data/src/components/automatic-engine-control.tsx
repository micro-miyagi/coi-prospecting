import { useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, PauseCircle, PlayCircle, RotateCcw } from 'lucide-react';
import {
  getGetStageOneGmailSendQueueQueryKey,
  useGetStageOneGmailSendQueue,
  usePauseStageOneGmailSendQueue,
  useResumeStageOneGmailSendQueue,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';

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
      <div className="flex items-center gap-2" data-testid="automatic-engine-control">
        <div className="flex items-center gap-1.5 text-xs text-[#666666]" role="status">
          <LoaderCircle size={16} className="animate-spin" />
          Checking…
        </div>
      </div>
    );
  }

  if (queueQuery.isError || !queue) {
    return (
      <div className="flex items-center gap-2" data-testid="automatic-engine-control">
        <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => queueQuery.refetch()} data-testid="button-retry-engine-state">
          <RotateCcw size={14} /> Retry
        </Button>
        <span className="text-xs font-semibold text-destructive" data-testid="engine-state-unavailable">Unavailable</span>
      </div>
    );
  }

  const paused = queue.settings.paused;
  const mutationFailed = pauseMutation.isError || startMutation.isError;

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="automatic-engine-control">
      {paused ? (
        <Button size="sm" className="h-8 shrink-0 gap-1.5" onClick={start} disabled={changingState} data-testid="button-start-engine">
          {startMutation.isPending ? <LoaderCircle size={14} className="animate-spin" /> : <PlayCircle size={14} />}
          Start engine
        </Button>
      ) : (
        <Button variant="outline" size="sm" className="h-8 shrink-0 gap-1.5" onClick={pause} disabled={changingState} data-testid="button-pause-engine">
          {pauseMutation.isPending ? <LoaderCircle size={14} className="animate-spin" /> : <PauseCircle size={14} />}
          Pause engine
        </Button>
      )}
      {paused ? (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#CCCCCC] bg-[#F5F5F5] px-2.5 py-1 text-xs font-semibold text-[#444444]" data-testid="engine-state-paused">
          <PauseCircle size={13} /> Paused
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B9D8C2] bg-[#F1F8F3] px-2.5 py-1 text-xs font-semibold text-[#205C32]" data-testid="engine-state-running">
          <PlayCircle size={13} /> Running
        </span>
      )}
      {mutationFailed && (
        <span className="basis-full text-xs font-medium text-destructive" role="alert">
          The control request did not confirm its outcome. Reloading the persisted engine state…
        </span>
      )}
    </div>
  );
}