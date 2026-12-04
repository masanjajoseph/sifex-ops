export const TCRA_OPERATOR_CODE = "1004";
export const TCRA_BASE_URL = process.env.TCRA_API_URL ?? "https://196.32.240.66:8443";

export enum TcraOperationCode {
  ACCEPTANCE = "OT01",
  DISPATCH = "OT02",
  DELIVERY_RECEIVED = "OT03",
  DELIVERED = "OT04",
  REVENUE = "OT05",
  SNAPSHOT = "OT06",
}

// Values match the TCRA OpenAPI enum exactly (case-sensitive).
// Verified against the live gateway on 2026-11-18: "Accepted" returns RC00,
// while lowercase "accepted" makes the gateway fail with HTTP 500 (empty body).
// The OpenAPI contract also exposes Cancellation, Stopped_Shipment, Invoiced
// and Undelivered; only the statuses SIFEX can currently produce are listed.
export enum TcraStatusCode {
  ACCEPTED = "Accepted",
  DISPATCHED = "Dispatched",
  DELIVERY_RECEIVED = "Delivery_received",
  DELIVERED = "Delivered",
}

export enum TcraResponseCode {
  OK = "RC00",
  GENERAL_ERROR = "RC01",
  INVALID_FORMAT = "RC02",
}

export interface TcraMsgInfo {
  timestamp: string;
  msgId: string;
  operationCode: TcraOperationCode;
  operationType?: TcraOperationCode;
  operatorCode: string;
}

export interface TcraCharge {
  chargeType: string;
  currency: string;
  amount: string;
}

export interface TcraTxnInfo {
  eventTimestamp: string;
  trackingNumber: string;
  postedBranch: string;
  postedRegion: string;
  destinationBranch: string;
  destinationRegion: string;
  locality: "international_incoming" | "international_outgoing" | "local";
  serviceCode: string;
  serviceTypeCode: string;
  status: TcraStatusCode;
  charges: TcraCharge[];
}

export interface TcraEvent {
  msgInfo: TcraMsgInfo;
  txnInfo: TcraTxnInfo;
}

export interface TcraEventRequest {
  eventsList: TcraEvent[];
}

export interface TcraMsgResponse {
  code: TcraResponseCode;
  txnId: string;
  message: string;
}

export interface TcraEventResponseItem {
  msgInfo: Pick<TcraMsgInfo, "timestamp" | "msgId">;
  msgResponse: TcraMsgResponse;
}

export type TcraEventResponse = TcraEventResponseItem[];

export interface TcraSnapshotRequest {
  msgInfo: TcraMsgInfo;
  txnInfo: { msgId: string }[];
}

export interface TcraSnapshotResponse {
  msgInfo: Pick<TcraMsgInfo, "timestamp" | "msgId">;
  msgResponse: TcraMsgResponse;
}

/**
 * Revenue submission (`POST /v1/api/revenue`).
 *
 * The TCRA contract uses a different txnInfo shape from tracking events: there
 * is no tracking number or status, only the amount and the revenue codes.
 */
export interface TcraRevenueTxnInfo {
  eventTimestamp: string;
  revenueTypeCode: string;
  revenueCategory: string;
  amount: string;
}

export interface TcraRevenue {
  msgInfo: Omit<TcraMsgInfo, "operationType">;
  txnInfo: TcraRevenueTxnInfo;
}

export interface TcraRevenueRequest {
  revenueList: TcraRevenue[];
}

export type TcraRevenueResponse = TcraEventResponseItem[];

export interface TcraCallbackRequest {
  msgInfo: TcraMsgInfo;
  missingMsgIds: { msgId: string }[];
}

export interface TcraCallbackResponse {
  msgInfo: Pick<TcraMsgInfo, "timestamp" | "msgId">;
  msgResponse: TcraMsgResponse;
}
