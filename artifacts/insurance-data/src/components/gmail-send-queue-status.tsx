import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, PauseCircle, PlayCircle, LoaderCircle } from 'lucide-react';
import {
  getGetStageOneGmailSendQueueQueryKey,
  useGetStageOneGmailSendQueue,
  usePauseStageOneGmailSendQueue,
  useResumeStageOneGmailSendQueue,
  useUpdateStageOneGmailSendSettings,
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
import { Input } from '@/components/ui/input';

export function StageOneGmailSendQueueStatus() {
  const queryClient = useQueryClient();
  const { data: queue, isLoading, isError } = useGetStageOneGmailSendQueue();
  const pauseMutation = usePauseStageOneGmailSendQueue();
  const resumeMutation = useResumeStageOneGmailSendQueue();
  const updateSettingsMutation = useUpdateStageOneGmailSendSettings();
  
  const [editingSettings, setEditingSettings] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    dailyLimit: 0,
    windowStart: '',
    windowEnd: '',
    minimumSpacingMinutes: 0,
  });

  if (isLoading) {
    return (
      <div className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
        <p className="text-sm text-[#666666]">Loading queue status…</p>
      </div>
    );
  }

  if (isError || !queue) {
    return (
      <div className="rounded-[6px] border border-destructive/25 bg-destructive/5 p-5 shadow-none sm:p-7">
        <p className="text-sm text-destructive">Could not load queue status.</p>
      </div>
    );
  }

  const { settings, counts } = queue;

  const handlePause = () => {
    pauseMutation.mutate({ data: { confirmed: true } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetStageOneGmailSendQueueQueryKey() });
      }
    });
  };

  const handleResume = () => {
    resumeMutation.mutate({ data: { confirmed: true } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetStageOneGmailSendQueueQueryKey() });
      }
    });
  };

  const startEditing = () => {
    setSettingsForm({
      dailyLimit: settings.dailyLimit,
      windowStart: settings.windowStart,
      windowEnd: settings.windowEnd,
      minimumSpacingMinutes: settings.minimumSpacingMinutes,
    });
    setEditingSettings(true);
  };

  const saveSettings = () => {
    updateSettingsMutation.mutate({
      data: {
        dailyLimit: Number(settingsForm.dailyLimit),
        windowStart: settingsForm.windowStart,
        windowEnd: settingsForm.windowEnd,
        minimumSpacingMinutes: Number(settingsForm.minimumSpacingMinutes),
      }
    }, {
      onSuccess: () => {
        setEditingSettings(false);
        queryClient.invalidateQueries({ queryKey: getGetStageOneGmailSendQueueQueryKey() });
      }
    });
  };

  return (
    <div className="space-y-6 mb-8">
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="queue-status-section">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Queue Status</h2>
            <div className="mt-2 flex items-center gap-2">
              {settings.paused ? (
                <div className="flex items-center gap-2 rounded-full border border-chart-2/30 bg-chart-2/10 px-3 py-1 text-sm font-semibold text-chart-2">
                  <PauseCircle size={16} /> Paused
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-full border border-chart-3/30 bg-chart-3/10 px-3 py-1 text-sm font-semibold text-chart-3">
                  <PlayCircle size={16} /> Running
                </div>
              )}
            </div>
          </div>
          <div>
            {settings.paused ? (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" className="gap-2" data-testid="button-resume-queue">
                    <PlayCircle size={16} /> Resume Queue
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent data-testid="dialog-resume-queue">
                  <AlertDialogHeader>
                    <AlertDialogTitle>Resume sending queue?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This will allow the system to send emails from the queue during the configured window.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={handleResume} disabled={resumeMutation.isPending} data-testid="button-confirm-resume">Resume</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" className="gap-2 border-chart-2/50 text-chart-2 hover:bg-chart-2/10" data-testid="button-pause-queue">
                    <PauseCircle size={16} /> Pause Queue
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent data-testid="dialog-pause-queue">
                  <AlertDialogHeader>
                    <AlertDialogTitle>Pause sending queue?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This will immediately stop any new emails from being sent. Jobs currently in progress may still complete.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={handlePause} disabled={pauseMutation.isPending} className="bg-chart-2 hover:bg-chart-2/90 text-[#FFFFFF]" data-testid="button-confirm-pause">Pause</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-md border border-[#DDDDDD] bg-muted/20 p-3">
            <p className="font-sans text-[10px] uppercase text-[#666666]">Pending</p>
            <p className="mt-1 text-lg font-semibold" data-testid="queue-count-pending">{counts.pending}</p>
          </div>
          <div className="rounded-md border border-[#DDDDDD] bg-muted/20 p-3">
            <p className="font-sans text-[10px] uppercase text-[#666666]">Running</p>
            <p className="mt-1 text-lg font-semibold" data-testid="queue-count-running">{counts.running}</p>
          </div>
          <div className="rounded-md border border-[#DDDDDD] bg-muted/20 p-3">
            <p className="font-sans text-[10px] uppercase text-[#666666]">Completed</p>
            <p className="mt-1 text-lg font-semibold" data-testid="queue-count-completed">{counts.completed}</p>
          </div>
          <div className="rounded-md border border-[#DDDDDD] bg-muted/20 p-3">
            <p className="font-sans text-[10px] uppercase text-[#666666]">Failed</p>
            <p className="mt-1 text-lg font-semibold text-destructive" data-testid="queue-count-failed">{counts.failed}</p>
          </div>
          <div className="rounded-md border border-[#DDDDDD] bg-muted/20 p-3">
            <p className="font-sans text-[10px] uppercase text-[#666666]">Review Items</p>
            <p className="mt-1 text-lg font-semibold" data-testid="queue-count-review">{counts.openReviewItems}</p>
          </div>
          <div className="rounded-md border border-[#DDDDDD] bg-muted/20 p-3">
            <p className="font-sans text-[10px] uppercase text-[#666666]">Confirmed Today</p>
            <p className="mt-1 text-lg font-semibold" data-testid="queue-count-confirmed-today">{counts.confirmedToday}</p>
          </div>
        </div>
      </section>

      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="queue-settings-section">
        <div className="flex items-center justify-between">
          <h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Sending Settings</h2>
          {!editingSettings && (
            <Button variant="ghost" size="sm" onClick={startEditing} data-testid="button-edit-queue-settings">Edit</Button>
          )}
        </div>

        {editingSettings ? (
          <div className="mt-5 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-[#111111]">Daily Limit</label>
                <Input
                  type="number"
                  min="1"
                  className="mt-1"
                  value={settingsForm.dailyLimit}
                  onChange={(e) => setSettingsForm({ ...settingsForm, dailyLimit: Number(e.target.value) })}
                  data-testid="input-queue-daily-limit"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#111111]">Minimum Spacing (minutes)</label>
                <Input
                  type="number"
                  min="0"
                  className="mt-1"
                  value={settingsForm.minimumSpacingMinutes}
                  onChange={(e) => setSettingsForm({ ...settingsForm, minimumSpacingMinutes: Number(e.target.value) })}
                  data-testid="input-queue-minimum-spacing"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#111111]">Window Start (HH:MM)</label>
                <Input
                  type="time"
                  className="mt-1"
                  value={settingsForm.windowStart}
                  onChange={(e) => setSettingsForm({ ...settingsForm, windowStart: e.target.value })}
                  data-testid="input-queue-window-start"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#111111]">Window End (HH:MM)</label>
                <Input
                  type="time"
                  className="mt-1"
                  value={settingsForm.windowEnd}
                  onChange={(e) => setSettingsForm({ ...settingsForm, windowEnd: e.target.value })}
                  data-testid="input-queue-window-end"
                />
              </div>
            </div>
            <div className="flex gap-2 justify-end pt-2">
              <Button variant="ghost" size="sm" onClick={() => setEditingSettings(false)} disabled={updateSettingsMutation.isPending} data-testid="button-cancel-queue-settings">Cancel</Button>
              <Button size="sm" onClick={saveSettings} disabled={updateSettingsMutation.isPending} data-testid="button-save-queue-settings">
                {updateSettingsMutation.isPending && <LoaderCircle size={14} className="mr-2 animate-spin" />}
                Save Settings
              </Button>
            </div>
          </div>
        ) : (
          <dl className="mt-5 grid gap-4 sm:grid-cols-2 text-sm">
            <div>
              <dt className="font-sans text-[10px] uppercase text-[#666666]">Daily Limit</dt>
              <dd className="mt-1 font-semibold" data-testid="text-queue-daily-limit">{settings.dailyLimit}</dd>
            </div>
            <div>
              <dt className="font-sans text-[10px] uppercase text-[#666666]">Minimum Spacing</dt>
              <dd className="mt-1 font-semibold" data-testid="text-queue-minimum-spacing">{settings.minimumSpacingMinutes} minutes</dd>
            </div>
            <div>
              <dt className="font-sans text-[10px] uppercase text-[#666666]">Sending Window ({settings.timeZone})</dt>
              <dd className="mt-1 font-semibold" data-testid="text-queue-window">{settings.windowStart} – {settings.windowEnd}</dd>
            </div>
            <div>
              <dt className="font-sans text-[10px] uppercase text-[#666666]">Sending Days</dt>
              <dd className="mt-1 font-semibold" data-testid="text-queue-days">{settings.sendingDays.join(', ')}</dd>
            </div>
          </dl>
        )}
      </section>
    </div>
  );
}
