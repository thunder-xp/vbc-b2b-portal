import { describe,expect,it,vi } from "vitest";
vi.mock("server-only",()=>({}));
import { IntegrationProviderUnavailableError,IntegrationTimeoutError } from "../../errors";
import { ChunkedStockSyncService,isRetryableStockSourceError,type StockSyncState,type StockSyncStore } from "../chunked-stock-sync";
import type { StockBalanceProvider,SupplierArrivalProvider } from "../../providers/one-c";
import { stockScanDue } from "../stock-scan-due";

describe("ChunkedStockSyncService",()=>{
  it("bounds intervening idle starts by the original observation, keeping manual and recovery paths", async () => {
    const store = fixture();
    const snapshotTime = "2026-12-23T23:50:00Z";
    let now = Date.parse(snapshotTime) + 7_199_999;
    Object.assign(store.state, { status: "succeeded", activeSyncId: null, snapshotTime, startedAt: snapshotTime });
    const service = new ChunkedStockSyncService(providerFixture(), supplierFixture(), store, () => now);
    expect((await service.start()).started).toBe(false);
    expect(store.start).not.toHaveBeenCalled();
    await service.start("manual");
    await service.start("watchdog");
    now++;
    expect(stockScanDue(store.state, now)).toBe(true);
    await service.start();
    expect(store.start.mock.calls).toEqual([["manual"], ["watchdog"], ["scheduled"]]);
    expect(stockScanDue({ ...store.state, status: "failed" }, now)).toBe(false);
    expect(stockScanDue({ ...store.state, activeSyncId: syncId }, now)).toBe(false);
    expect(stockScanDue({ ...store.state, snapshotTime: null }, now)).toBeNull();
  });
  it("reclaims stock_publication once without fetching the supplier snapshot again", async () => {
    const store = fixture(), supplier = supplierFixture();
    Object.assign(store.state, { status: "running", scanComplete: true, currentStage: "stock_publication" });
    const service = new ChunkedStockSyncService(providerFixture(), supplier, store);
    store.claim.mockResolvedValueOnce(false);
    expect((await service.continue(syncId)).pages).toBe(0);
    expect(store.publish).not.toHaveBeenCalled();
    await service.continue(syncId);
    await service.continue(syncId);
    expect(store.publish).toHaveBeenCalledOnce();
    expect(store.publish).toHaveBeenCalledWith(syncId, expect.any(String));
    expect(supplier.fetchSupplierOrderSnapshot).not.toHaveBeenCalled();
    expect(store.state.status).toBe("succeeded");
  });

  it("rejects incomplete publication and defers transient database failure for governed retry", async () => {
    for (const complete of [false,true]) {
      const store = fixture();
      Object.assign(store.state, { status: "running", scanComplete: complete, currentStage: "stock_publication" });
      store.publish.mockRejectedValueOnce(Object.assign(new Error(), {code:"57014"}));
      await new ChunkedStockSyncService(providerFixture(), supplierFixture(), store).continue(syncId);
      expect(store.publish).toHaveBeenCalledTimes(complete ? 1 : 0);
      expect(store.state.failedStage).toBe("stock_publication");
      expect(store.state.lastFailureRetryable).toBe(complete);
    }
  });

  it("preserves the published snapshot when a middle scan fails",async()=>{const store=fixture(),provider=providerFixture();provider.fetchBalances.mockRejectedValueOnce(new Error("failed"));await new ChunkedStockSyncService(provider,supplierFixture(),store).continue(syncId);expect(store.publish).not.toHaveBeenCalled();expect(store.state.status).toBe("failed");});
  it("publishes only after stock, supplier balance and supplier documents complete",async()=>{const store=fixture();const service=new ChunkedStockSyncService(providerFixture(),supplierFixture(),store);const first=await service.continue(syncId);expect(first.pages).toBe(5);expect(store.publish).not.toHaveBeenCalled();const second=await service.continue(syncId);expect(second.pages).toBe(1);expect(store.publish).toHaveBeenCalledOnce();expect(store.state.status).toBe("succeeded");});
  it("duplicate workers cannot process one checkpoint",async()=>{const store=fixture();store.claim.mockResolvedValueOnce(false);const provider=providerFixture();await new ChunkedStockSyncService(provider,supplierFixture(),store).continue(syncId);expect(provider.fetchWarehouses).not.toHaveBeenCalled();});
  it("does not publish partial arrivals when the supplier document snapshot fails",async()=>{const store=fixture();store.state.currentStage="supplier_order_documents";const supplier=supplierFixture();supplier.fetchSupplierOrderSnapshot.mockRejectedValueOnce(new Error("unavailable"));await new ChunkedStockSyncService(providerFixture(),supplier,store).continue(syncId);expect(store.publish).not.toHaveBeenCalled();expect(store.state.status).toBe("failed");});
  it("uses the persisted job snapshot when the worker clock crosses midnight",async()=>{const store=fixture();store.state.currentStage="supplier_arrival_balance";const supplier=supplierFixture();const clock=vi.fn().mockReturnValueOnce(Date.parse("2026-07-12T23:59:59Z")).mockReturnValue(Date.parse("2026-07-13T00:00:01Z"));await new ChunkedStockSyncService(providerFixture(),supplier,store,clock).continue(syncId);expect(supplier.fetchSupplierBalances).toHaveBeenCalledWith("2026-07-12T12:00:00Z");});
  it("retries a transient incoming HTTP 500 and keeps the same checkpoint",async()=>{const store=fixture();store.state.currentStage="incoming_scan";const provider=providerFixture();provider.fetchBalances.mockRejectedValueOnce(httpError(500));const sleep=vi.fn(async()=>undefined);await new ChunkedStockSyncService(provider,supplierFixture(),store,Date.now,{sleep,random:()=>0}).continue(syncId);expect(provider.fetchBalances).toHaveBeenCalledTimes(2);expect(sleep).toHaveBeenCalledOnce();expect(store.recordSourceOperation).toHaveBeenNthCalledWith(1,syncId,expect.objectContaining({stage:"incoming_scan",outcome:"retryable_failure",errorCode:"INCOMING_SCAN_HTTP_500"}));expect(store.recordSourceOperation).toHaveBeenNthCalledWith(2,syncId,expect.objectContaining({stage:"incoming_scan",outcome:"succeeded",retryIndex:1}));});
  it("does not retry a permanent authorization response",async()=>{const store=fixture();store.state.currentStage="incoming_scan";const provider=providerFixture();provider.fetchBalances.mockRejectedValueOnce(httpError(403));const sleep=vi.fn(async()=>undefined);await new ChunkedStockSyncService(provider,supplierFixture(),store,Date.now,{sleep,random:()=>0}).continue(syncId);expect(provider.fetchBalances).toHaveBeenCalledOnce();expect(sleep).not.toHaveBeenCalled();expect(store.state.lastFailureRetryable).toBe(false);});
  it("classifies timeout and temporary network loss as retryable but malformed responses as permanent",()=>{expect(isRetryableStockSourceError(new IntegrationTimeoutError())).toBe(true);expect(isRetryableStockSourceError(Object.assign(new IntegrationProviderUnavailableError(),{networkCode:"ECONNRESET"}))).toBe(true);expect(isRetryableStockSourceError(new Error("malformed"))).toBe(false);});
});

function providerFixture(){return{fetchWarehouses:vi.fn(async()=>({items:[],rowCount:0})),fetchBalances:vi.fn(async()=>({items:[],rowCount:0}))}satisfies StockBalanceProvider;}
function supplierFixture(){return{fetchSupplierBalances:vi.fn(async()=>({items:[],rowCount:0,received:0,groups:0,excluded:0})),fetchSupplierOrderSnapshot:vi.fn(async()=>[]),fetchSupplierOrderDocuments:vi.fn(async()=>[])}satisfies SupplierArrivalProvider;}
function fixture(){
  const state:StockSyncState={status:"queued",activeSyncId:syncId,lastFailedSyncId:null,snapshotTime:"2026-07-12T12:00:00Z",currentStage:"warehouse_scan",nextSkip:0,pageSize:500,pagesProcessed:0,sourceRequestCount:0,successfulSourceCalls:0,sourceNormalizedRows:0,stockSourceStagedRows:0,incomingSourceStagedRows:0,arrivalsSourceStagedRows:0,retryCount:0,recoveryAttemptCount:0,lastFailureRetryable:false,nextRecoveryAttemptAt:null,lastSuccessfulSourcePhase:null,technicalErrorCode:null,failedRequestKind:null,failedResourceName:null,failedHttpStatus:null,lastSchedulerSeenAt:null,expectedNextRunAt:null,physicalStockLastSourceSuccessAt:null,physicalStockLastPublicationAt:null,arrivalsLastSourceSuccessAt:null,arrivalsLastPublicationAt:null,physicalRows:0,reservedRows:0,incomingRows:0,warehousesLoaded:0,productsMatched:0,productsUnmatched:0,rowsPublished:0,rowsDeactivated:0,scanComplete:false,startedAt:null,lastSuccessfulSyncAt:null,errorCategory:null,failedStage:null,safeError:null,failedPage:null,updatedAt:"2026-07-12T12:00:00Z"};
  const store={state,start:vi.fn(async()=>({state,started:true})),resumeFailed:vi.fn(async()=>({state,resumed:true})),heartbeat:vi.fn(async()=>({recoveryRequired:false,recoveryAllowed:false,schedulerState:"FRESH" as const})),getState:vi.fn(async()=>state),claim:vi.fn(async()=>true),release:vi.fn(async()=>undefined),recordSourceOperation:vi.fn(async(_id,operation)=>{state.sourceRequestCount++;if(operation.outcome==="succeeded")state.successfulSourceCalls++;}),stageWarehouses:vi.fn(async()=>0),stageBalances:vi.fn(async()=>0),stageSupplierBalances:vi.fn(async()=>undefined),listSupplierOrderRefs:vi.fn(async():Promise<string[]>=>[]),stageSupplierDocuments:vi.fn(async()=>undefined),checkpoint:vi.fn(async(_id,input)=>{state.status="running";state.currentStage=input.stage;state.nextSkip=input.nextSkip;state.pagesProcessed++;state.scanComplete=input.complete??state.scanComplete;}),publish:vi.fn(async()=>{state.status="succeeded";state.activeSyncId=null;state.currentStage="completed";}),fail:vi.fn(async(_id,stage,page,_error,retryable)=>{state.status="failed";state.failedStage=stage;state.failedPage=page;state.activeSyncId=null;state.lastFailureRetryable=retryable;}),failLaunch:vi.fn(async()=>undefined)} satisfies StockSyncStore&{state:StockSyncState};
  return store;
}
function httpError(statusCode:number){return Object.assign(new Error(`HTTP ${statusCode}`),{diagnostic:{failedStage:"odata_response",receivedContentType:"application/json",requestKind:"stock_balance_scan",resourceName:"incoming",queryParameterNames:[],statusCode,jsonParseFailure:false,parseErrorName:null,bodyLength:0,bomDetected:false,emptyBody:false,retryAfterMs:null,safeErrorSummary:"upstream_error"}});}
const syncId="11111111-1111-4111-8111-111111111111";
