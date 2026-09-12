import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

type ProviderReply = { output_text: string };

const selections = [
  "Claims-Made", "Occurrence", "Policy Aggregate", "Project Aggregate",
  "Location Aggregate", "Additional Insured", "Waiver of Subrogation",
];
const checkboxAudit = selections.map((selection) => ({
  policyIndex: 0,
  selection,
  state: selection === "Occurrence" ? "checked" as const : "unmarked" as const,
  evidence: {
    page: 1,
    text: selection === "Occurrence" ? "X OCCURRENCE" : `${selection} unmarked`,
  },
}));
const extraction = {
  documentType: "coi" as const,
  insuredLegalName: "Northstar Plumbing LLC",
  insuredDbas: [],
  insuredAddress: "1 Main Street, Columbus OH",
  certificateHolder: "Example County",
  agencyName: "Example Agency",
  agencyAddress: "2 Agency Way, Columbus OH",
  producerName: "Example Producer",
  issueDate: "2026-01-02",
  insurers: ["Example Insurance Company"],
  policies: [{
    coverage: "General Liability",
    carrier: "Example Insurance Company",
    carrierIdentifier: "NAIC 12345",
    policyNumber: "GL-12345",
    effectiveDate: "2026-01-01",
    expirationDate: "2027-01-01",
    formBasis: "Occurrence",
    limits: [{
      type: "Each Occurrence",
      amount: 1_000_000,
      statedValue: null,
      currency: "USD",
      evidence: { page: 1, text: "EACH OCCURRENCE $1,000,000" },
    }],
    evidence: checkboxAudit.map((item) => item.evidence),
  }],
  uncertainFields: [],
  evidence: [{ page: 1, text: "CERTIFICATE OF LIABILITY INSURANCE" }],
};

function makePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    "<< /Length 92 >>\nstream\nBT /F1 18 Tf 72 720 Td (CERTIFICATE OF LIABILITY INSURANCE - Northstar Plumbing LLC) Tj ET\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => { pdf += `${String(offset).padStart(10, "0")} 00000 n \n`; });
  return Buffer.from(`${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

async function listen(server: ReturnType<typeof createServer>) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

let providerCalls = 0;
let providerExtraction = extraction;
const provider = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  assert.equal(request.method, "POST");
  assert.match(request.url ?? "", /\/v1\/responses$/);
  const replies: ProviderReply[] = [
    { output_text: JSON.stringify(providerExtraction) },
    { output_text: JSON.stringify({ extraction: providerExtraction, checkboxAudit }) },
    { output_text: JSON.stringify({ checkboxAudit }) },
  ];
  const reply = replies[providerCalls % 3]!;
  providerCalls += 1;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({
    id: `fake-response-${providerCalls}`,
    object: "response",
    status: "completed",
    output_text: reply.output_text,
    output: [{
      id: `fake-message-${providerCalls}`,
      type: "message",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: reply.output_text, annotations: [] }],
    }],
    usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 },
  }));
});
const providerUrl = await listen(provider);
process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = `${providerUrl}/v1`;
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "isolated-e2e-fake-key";

const [
  { default: app },
  { db, pool, companiesTable, coiRecordsTable, commercialRiskProfilesTable, commercialRiskProfileInsuranceInformationTable, commercialRiskProfilePolicyLimitRecordsTable, commercialRiskProfilePolicyRecordsTable, deliveriesTable, deliverySourceFilesTable, processingJobsTable, publicEntitiesTable, recordsRequestsTable, returnedBusinessRecordsTable },
  { and, eq, inArray },
  { gmailDraftOperations },
  { gmailReplyImportDependencies, STAGE_ONE_GMAIL_INTAKE_JOB_TYPE },
  { vendorListProcessingDependencies },
  { stageTwoDependencies },
  { coiExtractionDependencies },
  { enqueueJob, claimNextJob },
  { requireWorkerTestIsolation, runBusinessResolutionWorkerOnce, runCoiExtractionWorkerOnce, runStageOneGmailIntakeWorkerOnce, runStageOneGmailPreparationWorkerOnce, runStageOneGmailWorkerOnce, runStageTwoCreateWorkerOnce, runVendorListWorkerOnce },
] = await Promise.all([
  import("./app"),
  import("@workspace/db"),
  import("drizzle-orm"),
  import("./lib/gmailDrafts"),
  import("./lib/gmail-reply-import"),
  import("./lib/vendor-list-proposals"),
  import("./lib/stage-two-records-requests"),
  import("./lib/coi-extraction"),
  import("./jobs/queue"),
  import("./worker"),
]);

const apiServer = app.listen(0);
const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}/api`;
const objects = new Map<string, Buffer>();
const sent = new Map<string, { messageId: string; threadId: string; sentAt: Date }>();
let draftNumber = 0;
let sendCount = 0;
let incoming: {
  id: string;
  requestId: string;
  attachmentId: string;
  filename: string;
  contentType: string;
  bytes: Buffer;
} | null = null;

function jobsFor(id: string, jobType?: string) {
  return db.select().from(processingJobsTable).where(jobType
    ? and(eq(processingJobsTable.relatedRecordId, id), eq(processingJobsTable.jobType, jobType))
    : eq(processingJobsTable.relatedRecordId, id));
}

const originalOperations = { ...gmailDraftOperations };
const originalReplyDependencies = { ...gmailReplyImportDependencies };
const originalVendorDependencies = { ...vendorListProcessingDependencies };
const originalStageTwoDependencies = { ...stageTwoDependencies };
const originalCoiDependencies = { ...coiExtractionDependencies };

function installExternalFakes() {
  Object.assign(gmailDraftOperations, {
    create: async () => ({ draftId: `draft-${++draftNumber}`, threadId: `thread-${draftNumber}` }),
    update: async (draftId: string) => ({ draftId, threadId: `thread-${draftId}` }),
    delete: async () => {},
    findSent: async (threadId: string) => sent.get(threadId) ?? null,
    findSentByCorrelation: async () => ({ kind: "absent" as const }),
    send: async (draftId: string) => {
      sendCount += 1;
      const threadId = `thread-${draftId}`;
      const result = { messageId: `sent-${draftId}`, threadId, sentAt: new Date("2026-01-03T15:00:00Z") };
      sent.set(threadId, result);
      return result;
    },
    findDraftByCorrelation: async () => [],
    buildCorrelationIndex: async () => {
      const matches = new Map<string, { draftId: string; threadId: string }[]>();
      return {
        find: ({ to, subject }: { to: string; subject: string }) => matches.get(`${to}\0${subject}`) ?? [],
        add: ({ to, subject }: { to: string; subject: string }, draft: { draftId: string; threadId: string }) => {
          matches.set(`${to}\0${subject}`, [draft]);
        },
      };
    },
  });
  Object.assign(gmailReplyImportDependencies, {
    getConnectedAddress: async () => "operator@example.test",
    getMessage: async () => {
      assert.ok(incoming);
      return {
        id: incoming.id, threadId: `inbound-${incoming.requestId}`,
        receivedAt: new Date("2026-01-04T15:00:00Z"),
        senderName: "Records Officer", senderEmail: "records@example.gov",
        subject: `Re: ${incoming.requestId}`, snippet: "",
        bodyText: incoming.requestId, labelIds: ["INBOX"],
        attachments: [{
          attachmentId: incoming.attachmentId, filename: incoming.filename,
          contentType: incoming.contentType, sizeBytes: incoming.bytes.byteLength,
        }],
      };
    },
    findPublicRecordsLabel: async () => "PUBLIC-RECORDS",
    downloadAttachment: async () => {
      assert.ok(incoming);
      return incoming.bytes;
    },
    storeAttachment: async ({ bytes, objectId }: { bytes: Buffer; objectId: string }) => {
      const objectPath = `/objects/source-files/${objectId}`;
      objects.set(objectPath, bytes);
      return { objectPath, storageGeneration: "1", sizeBytes: bytes.byteLength };
    },
    deleteAttachment: async (path: string) => { objects.delete(path); },
    verifyAttachment: async (path: string) => ({
      exists: objects.has(path), storageGeneration: "1", sizeBytes: objects.get(path)?.byteLength,
    }),
  });
  vendorListProcessingDependencies.readSourceFile = async (id: string) => {
    const [source] = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, id));
    const bytes = source && objects.get(source.objectPath);
    return source && bytes ? { sourceFile: source, bytes } : null;
  };
  Object.assign(stageTwoDependencies, {
    store: async (bytes: Buffer, objectId: string) => {
      const objectPath = `/objects/source-files/${objectId}`;
      objects.set(objectPath, bytes);
      return { objectPath, storageGeneration: "1", sizeBytes: bytes.byteLength };
    },
    read: async (path: string) => {
      const bytes = objects.get(path);
      if (!bytes) throw new Error("missing fake Stage 2 attachment");
      return bytes;
    },
  });
  coiExtractionDependencies.readSourceFile = async (id: string) => {
    const [source] = await db.select().from(deliverySourceFilesTable)
      .where(eq(deliverySourceFilesTable.id, id));
    const bytes = source && objects.get(source.objectPath);
    return source && bytes ? { sourceFile: source, bytes } : null;
  };
}

async function close(server: { close(callback: (error?: Error) => void): void }) {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test("isolated full automated flow persists a real-rendered COI and preserves deletion guards", async () => {
  requireWorkerTestIsolation();
  installExternalFakes();
  const isolation = { verifyExternalServicesIsolated: () => {
    assert.notEqual(gmailReplyImportDependencies.getMessage, originalReplyDependencies.getMessage);
    assert.notEqual(coiExtractionDependencies.readSourceFile, originalCoiDependencies.readSourceFile);
  }};
  const settings = {
    paused: false, dailyLimit: 100, sendingDays: [], windowStart: "00:00",
    windowEnd: "23:59", minimumSpacingMinutes: 0,
  };
  try {
    await assert.rejects(
      fetch("http://127.0.0.1:1106/credential"),
      (error: unknown) => {
        const cause = (error as { cause?: { message?: string } }).cause;
        return /Isolated validation blocked outbound connection/.test(
          cause?.message ?? String(error),
        );
      },
      "the validation guard must deny the Replit credential sidecar",
    );
    const imported = await fetch(`${apiUrl}/public-entities/import`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        confirmed: true,
        csv: "officialName,entityType,state,publicRecordsEmail\nExample County,County,OH,records@example.gov\n",
      }),
    });
    assert.equal(imported.status, 201);
    const importResult = await imported.json() as { createdEntityIds: string[] };
    const entityId = importResult.createdEntityIds[0]!;
    assert.equal(
      (await db.select().from(companiesTable)).length,
      0,
      "starting the workflow must not pre-create Businesses",
    );

    const started = await fetch(`${apiUrl}/records-requests/stage-1-automatic`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        publicEntityIds: [entityId], recordsStartDate: "2025-01-01",
        recordsEndDate: "2025-12-31", confirmed: true,
      }),
    });
    assert.equal(started.status, 201);
    const startedResult = await started.json() as { createdRequestIds: string[] };
    const stageOneId = startedResult.createdRequestIds[0]!;

    const [prepareOne] = await jobsFor(stageOneId, "stage-one.gmail.prepare");
    await runStageOneGmailPreparationWorkerOnce({ jobIds: [prepareOne!.id], testIsolation: isolation });
    const [sendOne] = await jobsFor(stageOneId, "stage-one.gmail.send");
    await runStageOneGmailWorkerOnce({
      jobIds: [sendOne!.id], testIsolation: isolation, settingsOverride: settings, pauseQueue: async () => {},
    });

    incoming = {
      id: "vendor-list-reply", requestId: stageOneId, attachmentId: "vendors",
      filename: "vendors.csv", contentType: "text/csv",
      bytes: Buffer.from("Vendor Name,Vendor Number\nNorthstar Plumbing LLC,V-1001\n"),
    };
    const vendorIntakeInput = {
      jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE, idempotencyKey: incoming.id,
      relatedRecordType: "records_request", relatedRecordId: stageOneId,
      payload: { gmailMessageId: incoming.id, recordsRequestId: stageOneId },
    } as const;
    const [vendorIntake, duplicateVendorIntake] = await Promise.all([
      enqueueJob(vendorIntakeInput),
      enqueueJob(vendorIntakeInput),
    ]);
    assert.equal(
      vendorIntake.id,
      duplicateVendorIntake.id,
      "concurrent retries of the same inbound reply must converge on one durable job",
    );
    await runStageOneGmailIntakeWorkerOnce({ jobIds: [vendorIntake.id], testIsolation: isolation });
    const vendorSource = (await db.select().from(deliverySourceFilesTable)).find((row) => row.originalFilename === "vendors.csv")!;
    const [vendorJob] = await jobsFor(vendorSource.id, "stage-one-vendor-list");
    await runVendorListWorkerOnce({ jobIds: [vendorJob!.id], testIsolation: isolation });
    const [businessJob] = await jobsFor(stageOneId, "returned-business.resolve");
    await runBusinessResolutionWorkerOnce({ jobIds: [businessJob!.id], testIsolation: isolation });
    const [business] = await db.select().from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.recordsRequestId, stageOneId));
    assert.ok(business?.companyId, "accepted vendor must be resolved before Stage 2");
    const [company] = await db.select().from(companiesTable).where(eq(companiesTable.id, business.companyId!));
    assert.equal(company!.legalName, "Northstar Plumbing LLC");

    const [stageTwoJob] = await jobsFor(stageOneId, "stage-two.records.create");
    await runStageTwoCreateWorkerOnce({ jobIds: [stageTwoJob!.id], testIsolation: isolation });
    const [stageTwo] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.originatingStageOneRequestId, stageOneId));
    assert.ok(stageTwo);
    const [prepareTwo] = await jobsFor(stageTwo!.id, "stage-one.gmail.prepare");
    await runStageOneGmailPreparationWorkerOnce({ jobIds: [prepareTwo!.id], testIsolation: isolation });
    const [sendTwo] = await jobsFor(stageTwo!.id, "stage-one.gmail.send");
    await runStageOneGmailWorkerOnce({
      jobIds: [sendTwo!.id], testIsolation: isolation, settingsOverride: settings, pauseQueue: async () => {},
    });

    incoming = {
      id: "coi-reply", requestId: stageTwo!.id, attachmentId: "coi",
      filename: "northstar-coi.pdf", contentType: "application/pdf", bytes: makePdf(),
    };
    const coiIntake = await enqueueJob({
      jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE, idempotencyKey: incoming.id,
      relatedRecordType: "records_request", relatedRecordId: stageTwo!.id,
      payload: { gmailMessageId: incoming.id, recordsRequestId: stageTwo!.id },
    });
    await runStageOneGmailIntakeWorkerOnce({ jobIds: [coiIntake.id], testIsolation: isolation });
    const coiSource = (await db.select().from(deliverySourceFilesTable))
      .find((row) => row.originalFilename === "northstar-coi.pdf")!;
    const [coiJob] = await jobsFor(coiSource.id, "coi-extraction");
    await runCoiExtractionWorkerOnce({ jobIds: [coiJob!.id], testIsolation: isolation });
    assert.equal(providerCalls, 3, "real renderer/extraction must reach all three provider passes");
    const [coi] = await db.select().from(coiRecordsTable).where(eq(coiRecordsTable.sourceFileId, coiSource.id));
    assert.ok(coi);
    assert.equal(coi!.returnedBusinessRecordId, business!.id);
    const [profile] = await db.select().from(commercialRiskProfilesTable)
      .where(eq(commercialRiskProfilesTable.companyId, business!.companyId!));
    assert.ok(profile, "a resolved COI must create the connected Business risk profile");
    const [insurance] = await db.select().from(commercialRiskProfileInsuranceInformationTable)
      .where(eq(commercialRiskProfileInsuranceInformationTable.profileId, profile!.id));
    assert.equal(insurance!.incumbentAgency, "Example Agency");
    assert.equal(insurance!.incumbentProducer, "Example Producer");
    const [policy] = await db.select().from(commercialRiskProfilePolicyRecordsTable)
      .where(eq(commercialRiskProfilePolicyRecordsTable.insuranceInformationId, insurance!.id));
    assert.deepEqual({
      coverage: policy!.coverage,
      carrier: policy!.carrier,
      carrierIdentifier: policy!.carrierIdentifier,
      policyNumber: policy!.policyNumber,
      effectiveDate: policy!.effectiveDate,
      expirationDate: policy!.expirationDate,
      formBasis: policy!.policyFormBasis,
    }, {
      coverage: "General Liability",
      carrier: "Example Insurance Company",
      carrierIdentifier: "NAIC 12345",
      policyNumber: "GL-12345",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
      formBasis: "Occurrence",
    });
    const [limit] = await db.select().from(commercialRiskProfilePolicyLimitRecordsTable)
      .where(eq(commercialRiskProfilePolicyLimitRecordsTable.policyRecordId, policy!.id));
    assert.deepEqual(
      { type: limit!.limitType, amount: limit!.limitAmount, currency: limit!.currency },
      { type: "Each Occurrence", amount: 1_000_000, currency: "USD" },
    );

    // A second normal automated request has two accepted vendors. The shared
    // Custodian/vendor number is deliberately contradictory, so one resolves
    // automatically while the other remains an operator identity exception.
    const mixedStart = await fetch(`${apiUrl}/records-requests/stage-1-automatic`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        publicEntityIds: [entityId], recordsStartDate: "2024-01-01",
        recordsEndDate: "2024-12-31", confirmed: true,
      }),
    });
    assert.equal(mixedStart.status, 201);
    const mixedStageOneId = (await mixedStart.json() as { createdRequestIds: string[] }).createdRequestIds[0]!;
    const [mixedPrepareOne] = await jobsFor(mixedStageOneId, "stage-one.gmail.prepare");
    await runStageOneGmailPreparationWorkerOnce({ jobIds: [mixedPrepareOne!.id], testIsolation: isolation });
    const [mixedSendOne] = await jobsFor(mixedStageOneId, "stage-one.gmail.send");
    await runStageOneGmailWorkerOnce({
      jobIds: [mixedSendOne!.id], testIsolation: isolation, settingsOverride: settings, pauseQueue: async () => {},
    });
    incoming = {
      id: "mixed-vendor-list-reply", requestId: mixedStageOneId, attachmentId: "mixed-vendors",
      filename: "mixed-vendors.csv", contentType: "text/csv",
      bytes: Buffer.from(
        "Vendor Name,Vendor Number\nClear Vendor LLC,V-2000\nException Vendor LLC,V-1001\n",
      ),
    };
    const mixedIntake = await enqueueJob({
      jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE, idempotencyKey: incoming.id,
      relatedRecordType: "records_request", relatedRecordId: mixedStageOneId,
      payload: { gmailMessageId: incoming.id, recordsRequestId: mixedStageOneId },
    });
    await runStageOneGmailIntakeWorkerOnce({ jobIds: [mixedIntake.id], testIsolation: isolation });
    const mixedSource = (await db.select().from(deliverySourceFilesTable))
      .find((row) => row.originalFilename === "mixed-vendors.csv")!;
    const [mixedVendorJob] = await jobsFor(mixedSource.id, "stage-one-vendor-list");
    await runVendorListWorkerOnce({ jobIds: [mixedVendorJob!.id], testIsolation: isolation });
    const mixedBusinessRowsBeforeResolution = await db.select().from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.recordsRequestId, mixedStageOneId));
    const clearBusinessId = mixedBusinessRowsBeforeResolution.find(
      (row) => row.businessName === "Clear Vendor LLC",
    )!.id;
    const exceptionBusinessId = mixedBusinessRowsBeforeResolution.find(
      (row) => row.businessName === "Exception Vendor LLC",
    )!.id;
    const mixedBusinessJobs = await jobsFor(mixedStageOneId, "returned-business.resolve");
    assert.equal(mixedBusinessJobs.length, 2);
    const clearBusinessJob = mixedBusinessJobs.find(
      (job) => job.payload.returnedBusinessRecordId === clearBusinessId,
    )!;
    const exceptionBusinessJob = mixedBusinessJobs.find(
      (job) => job.payload.returnedBusinessRecordId === exceptionBusinessId,
    )!;
    await runBusinessResolutionWorkerOnce({
      jobIds: [clearBusinessJob.id], maxJobs: 1, testIsolation: isolation,
    });
    await runBusinessResolutionWorkerOnce({
      jobIds: [exceptionBusinessJob.id], maxJobs: 1, testIsolation: isolation,
    });
    const mixedBusinesses = await db.select().from(returnedBusinessRecordsTable)
      .where(eq(returnedBusinessRecordsTable.recordsRequestId, mixedStageOneId));
    const clearBusiness = mixedBusinesses.find((row) => row.businessName === "Clear Vendor LLC")!;
    const exceptionBusiness = mixedBusinesses.find((row) => row.businessName === "Exception Vendor LLC")!;
    assert.ok(clearBusiness.companyId, "the clear vendor resolves despite the separate exception");
    assert.equal(exceptionBusiness.companyId, null, "conflicting Custodian/vendor identity requires review");

    const [mixedStageTwoJob] = await jobsFor(mixedStageOneId, "stage-two.records.create");
    await runStageTwoCreateWorkerOnce({ jobIds: [mixedStageTwoJob!.id], testIsolation: isolation });
    const [mixedStageTwo] = await db.select().from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.originatingStageOneRequestId, mixedStageOneId));
    const stageTwoCsv = objects.get(mixedStageTwo!.outboundAttachmentPath!)!.toString("utf8");
    assert.match(stageTwoCsv, /Clear Vendor LLC/);
    assert.match(stageTwoCsv, /Exception Vendor LLC/);
    const [mixedPrepareTwo] = await jobsFor(mixedStageTwo!.id, "stage-one.gmail.prepare");
    await runStageOneGmailPreparationWorkerOnce({ jobIds: [mixedPrepareTwo!.id], testIsolation: isolation });
    const [mixedSendTwo] = await jobsFor(mixedStageTwo!.id, "stage-one.gmail.send");
    await runStageOneGmailWorkerOnce({
      jobIds: [mixedSendTwo!.id], testIsolation: isolation, settingsOverride: settings, pauseQueue: async () => {},
    });
    const sendsBeforeEmptyRepeat = sendCount;
    await runStageOneGmailWorkerOnce({
      jobIds: [mixedSendTwo!.id], testIsolation: isolation, settingsOverride: settings, pauseQueue: async () => {},
    });
    assert.equal(sendCount, sendsBeforeEmptyRepeat, "a completed send job is never sent again");

    providerExtraction = { ...extraction, insuredLegalName: "Clear Vendor LLC" };
    incoming = {
      id: "mixed-clear-coi-reply", requestId: mixedStageTwo!.id, attachmentId: "mixed-clear-coi",
      filename: "mixed-clear.pdf", contentType: "application/pdf", bytes: makePdf(),
    };
    const clearIntake = await enqueueJob({
      jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE, idempotencyKey: incoming.id,
      relatedRecordType: "records_request", relatedRecordId: mixedStageTwo!.id,
      payload: { gmailMessageId: incoming.id, recordsRequestId: mixedStageTwo!.id },
    });
    await runStageOneGmailIntakeWorkerOnce({ jobIds: [clearIntake.id], testIsolation: isolation });
    const clearSource = (await db.select().from(deliverySourceFilesTable))
      .find((row) => row.originalFilename === "mixed-clear.pdf")!;
    const [clearCoiJob] = await jobsFor(clearSource.id, "coi-extraction");
    await runCoiExtractionWorkerOnce({ jobIds: [clearCoiJob!.id], testIsolation: isolation });
    assert.equal(
      (await db.select().from(coiRecordsTable).where(eq(coiRecordsTable.sourceFileId, clearSource.id))).length,
      1,
      "a clear vendor COI persists while another accepted vendor identity remains unresolved",
    );

    providerExtraction = { ...extraction, insuredLegalName: "Exception Vendor LLC" };
    incoming = {
      id: "mixed-exception-coi-reply", requestId: mixedStageTwo!.id, attachmentId: "mixed-exception-coi",
      filename: "mixed-exception.pdf", contentType: "application/pdf", bytes: makePdf(),
    };
    const exceptionIntake = await enqueueJob({
      jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE, idempotencyKey: incoming.id,
      relatedRecordType: "records_request", relatedRecordId: mixedStageTwo!.id,
      payload: { gmailMessageId: incoming.id, recordsRequestId: mixedStageTwo!.id },
    });
    const sameExceptionIntake = await enqueueJob({
      jobType: STAGE_ONE_GMAIL_INTAKE_JOB_TYPE, idempotencyKey: incoming.id,
      relatedRecordType: "records_request", relatedRecordId: mixedStageTwo!.id,
      payload: { gmailMessageId: incoming.id, recordsRequestId: mixedStageTwo!.id },
    });
    assert.equal(exceptionIntake.id, sameExceptionIntake.id, "repeated COI reply intake is idempotent");
    await runStageOneGmailIntakeWorkerOnce({ jobIds: [exceptionIntake.id], testIsolation: isolation });
    const exceptionSource = (await db.select().from(deliverySourceFilesTable))
      .find((row) => row.originalFilename === "mixed-exception.pdf")!;
    const [exceptionCoiJob] = await jobsFor(exceptionSource.id, "coi-extraction");
    const providerCallsBeforeConnection = providerCalls;
    await runCoiExtractionWorkerOnce({ jobIds: [exceptionCoiJob!.id], testIsolation: isolation });
    assert.equal(providerCalls, providerCallsBeforeConnection + 3);
    assert.equal(
      (await db.select().from(coiRecordsTable).where(eq(coiRecordsTable.sourceFileId, exceptionSource.id))).length,
      0,
    );
    const connected = await fetch(
      `${apiUrl}/companies/${clearBusiness.companyId}/returned-business-records`,
      {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnedBusinessRecordId: exceptionBusiness.id }),
      },
    );
    assert.equal(connected.status, 200);
    assert.equal(
      (await db.select().from(coiRecordsTable).where(eq(coiRecordsTable.sourceFileId, exceptionSource.id))).length,
      1,
      "manual identity connection consumes the saved extraction proposal",
    );
    assert.equal(
      providerCalls,
      providerCallsBeforeConnection + 3,
      "manual resolution must save cached extraction evidence without another AI request",
    );
    await runCoiExtractionWorkerOnce({ jobIds: [exceptionCoiJob!.id], testIsolation: isolation });
    assert.equal(
      (await db.select().from(coiRecordsTable).where(eq(coiRecordsTable.sourceFileId, exceptionSource.id))).length,
      1,
      "repeated completed COI worker work cannot duplicate a COI or policy",
    );

    // A worker interruption after claim expiry is recovered by a later bounded
    // worker pass; the same durable preparation job yields one draft/send.
    const recoveryStart = await fetch(`${apiUrl}/records-requests/stage-1-automatic`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        publicEntityIds: [entityId], recordsStartDate: "2023-01-01",
        recordsEndDate: "2023-12-31", confirmed: true,
      }),
    });
    assert.equal(recoveryStart.status, 201);
    const recoveryStageOneId = (
      await recoveryStart.json() as { createdRequestIds: string[] }
    ).createdRequestIds[0]!;
    const [recoveryPreparation] = await jobsFor(recoveryStageOneId, "stage-one.gmail.prepare");
    const interrupted = await claimNextJob("interrupted-worker", {
      jobIds: [recoveryPreparation!.id], claimLengthMs: 1,
    });
    assert.equal(interrupted!.status, "Running");
    await new Promise((resolve) => setTimeout(resolve, 10));
    await runStageOneGmailPreparationWorkerOnce({
      jobIds: [recoveryPreparation!.id], testIsolation: isolation,
    });
    const [recoveredSend] = await jobsFor(recoveryStageOneId, "stage-one.gmail.send");
    const sendsBeforeRecovery = sendCount;
    await runStageOneGmailWorkerOnce({
      jobIds: [recoveredSend!.id], testIsolation: isolation, settingsOverride: settings, pauseQueue: async () => {},
    });
    assert.equal(sendCount, sendsBeforeRecovery + 1, "expired claim recovery sends exactly once");

    const evidencePreview = await fetch(`${apiUrl}/records-requests/${stageOneId}/deletion-preview`);
    assert.equal(evidencePreview.status, 200);
    const evidence = await evidencePreview.json() as { blockers: string[]; scope: string; fingerprint: string };
    assert.ok(evidence.blockers.some((blocker) => blocker.includes("evidence for COI")));

    const active = await enqueueJob({
      jobType: "isolated-e2e.active", idempotencyKey: "active-job",
      relatedRecordType: "records_request", relatedRecordId: stageOneId, payload: {},
    });
    const claimed = await claimNextJob("isolated-e2e-worker", { jobIds: [active.id] });
    assert.equal(claimed!.status, "Running");
    const activePreview = await fetch(`${apiUrl}/records-requests/${stageOneId}/deletion-preview`);
    const activeResult = await activePreview.json() as { blockers: string[]; scope: string; fingerprint: string };
    assert.ok(activeResult.blockers.some((blocker) => blocker.includes("is Running")));
    const deletion = await fetch(`${apiUrl}/records-requests/${stageOneId}`, {
      method: "DELETE", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmed: true, scope: activeResult.scope, fingerprint: activeResult.fingerprint }),
    });
    assert.equal(deletion.status, 409);
  } finally {
    Object.assign(gmailDraftOperations, originalOperations);
    Object.assign(gmailReplyImportDependencies, originalReplyDependencies);
    Object.assign(vendorListProcessingDependencies, originalVendorDependencies);
    Object.assign(stageTwoDependencies, originalStageTwoDependencies);
    Object.assign(coiExtractionDependencies, originalCoiDependencies);
    await close(apiServer);
    await close(provider);
    await pool.end();
  }
});