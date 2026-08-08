/**
 * ConnectionManager.js
 * Manages WebSocket connections to ensure compliance with ESP32 limitations:
 * 1. Max concurrent connections (limit: 4)
 * 2. Delay between connection attempts (200ms) - Enforced as "Serialized Handshakes"
 */
class ConnectionManager {
    constructor() {
        // ESP32 has a small global WebSocket budget. Keep one spare connection
        // and also prevent a single endpoint type from consuming every slot.
        this.maxTotal = 4;
        this.maxPerType = 2;
        this.handshakeDelayMs = 200;
        this.activeCounts = { ws: 0, events: 0, audio: 0 };
        
        this.connectionQueue = [];
        this.processingQueue = false;
        
        // Track active sockets to decrement count on close
        this.activeSockets = new Set();
        // Map socket to its type to release correct counter
        this.socketTypes = new Map();
        
        // Reservation Timeout (to prevent leaks if trackConnection is not called)
        // Map of requestId -> timeoutId
        this.reservationTimeouts = new Map();
        // Map of requestId -> type
        this.reservationTypes = new Map();
    }

    /**
     * Request permission to connect.
     * Returns a promise that resolves with a requestId when it's safe to start a NEW connection handshake.
     * This ensures connections do not exceed the max limit per interface.
     * @param {string} type 'ws' | 'events' | 'audio'
     */
    async requestConnection(type) {
        if (!['ws', 'events', 'audio'].includes(type)) {
            console.warn(`[ConnectionManager] Unknown type '${type}', defaulting to 'ws'`);
            type = 'ws';
        }

        // Add to queue
        return new Promise((resolve, reject) => {
            const requestId = Date.now().toString(36) + Math.random().toString(36).substr(2);
            this.connectionQueue.push({ resolve, reject, requestId, type });
            this.processQueue();
        });
    }

    async processQueue() {
        if (this.processingQueue) return;
        this.processingQueue = true;

        while (this.connectionQueue.length > 0 && this.getActiveTotal() < this.maxTotal) {
            const nextIndex = this.connectionQueue.findIndex(
                request => this.activeCounts[request.type] < this.maxPerType
            );
            if (nextIndex === -1) break;

            const [{ resolve, requestId, type }] = this.connectionQueue.splice(nextIndex, 1);

            // Grant slot
            this.activeCounts[type]++;
            console.log(`[ConnectionManager] Granting slot for ${type}. Active: ${JSON.stringify(this.activeCounts)}`);
            
            // Reservation Timeout
            const timeoutId = setTimeout(() => {
                 console.warn(`[ConnectionManager] Handshake timeout for ${requestId} (${type}). Resetting lock.`);
                 this.releaseSlot(requestId);
            }, 5000);
            
            this.reservationTimeouts.set(requestId, timeoutId);
            this.reservationTypes.set(requestId, type);

            resolve(requestId);

            // Serialize handshakes instead of releasing several sockets in the
            // same event-loop tick. The reservation count remains active while
            // the caller creates and tracks its WebSocket.
            if (this.connectionQueue.length > 0 && this.getActiveTotal() < this.maxTotal) {
                await new Promise(resolveDelay => setTimeout(resolveDelay, this.handshakeDelayMs));
            }
        }

        this.processingQueue = false;
    }

    getActiveTotal() {
        return Object.values(this.activeCounts).reduce((total, count) => total + count, 0);
    }

    /**
     * Registers a socket to track its lifecycle.
     * MUST be called immediately after WebSocket creation.
     * @param {WebSocket} ws The socket to track
     * @param {string} requestId The request ID returned by requestConnection
     */
    trackConnection(ws, requestId) {
        // Clear reservation timeout
        if (requestId && this.reservationTimeouts.has(requestId)) {
            clearTimeout(this.reservationTimeouts.get(requestId));
            this.reservationTimeouts.delete(requestId);
            // We don't delete reservationTypes here, we need it to know the type? 
            // No, we get type from reservationTypes map and move it to socketTypes.
        }

        if (!ws) return;
        if (this.activeSockets.has(ws)) return;
        
        // Determine type
        let type = 'ws'; // default
        if (requestId && this.reservationTypes.has(requestId)) {
            type = this.reservationTypes.get(requestId);
            this.reservationTypes.delete(requestId);
        } else {
            console.warn('[ConnectionManager] trackConnection called without valid requestId or type info. Assuming ws.');
        }

        console.log(`[ConnectionManager] Tracking connection for ${type}`);
        this.activeSockets.add(ws);
        this.socketTypes.set(ws, type);
        
        const cleanup = () => {
            if (this.activeSockets.has(ws)) {
                this.activeSockets.delete(ws);
                const socketType = this.socketTypes.get(ws);
                this.socketTypes.delete(ws);
                
                // Release count
                if (socketType && this.activeCounts[socketType] !== undefined) {
                    this.activeCounts[socketType] = Math.max(0, this.activeCounts[socketType] - 1);
                }
                
                console.log(`[ConnectionManager] Connection closed (${socketType}). Active: ${JSON.stringify(this.activeCounts)}`);
                
                // Trigger queue processing
                this.processQueue();
            }
        };

        ws.addEventListener('close', cleanup);
    }

    /**
     * Manually release a connection slot.
     * Use this if WebSocket creation fails synchronously after requestConnection() succeeds.
     * @param {string} requestId Optional request ID to clear timeout
     */
    releaseSlot(requestId) {
        let type = null;
        
        if (requestId) {
            if (this.reservationTimeouts.has(requestId)) {
                clearTimeout(this.reservationTimeouts.get(requestId));
                this.reservationTimeouts.delete(requestId);
            }
            if (this.reservationTypes.has(requestId)) {
                type = this.reservationTypes.get(requestId);
                this.reservationTypes.delete(requestId);
            }
        }

        if (type && this.activeCounts[type] !== undefined) {
             this.activeCounts[type] = Math.max(0, this.activeCounts[type] - 1);
             console.log(`[ConnectionManager] Slot released manually (${type}). Active: ${JSON.stringify(this.activeCounts)}`);
        } else {
            // Fallback if we don't know type (shouldn't happen with correct usage)
            console.warn('[ConnectionManager] releaseSlot called but type unknown or not found.');
        }

        this.processQueue();
    }
    
    /**
     * Report that the handshake failed immediately (e.g. in catch block).
     * This releases the slot.
     * @param {string} requestId The request ID
     */
    reportHandshakeFailure(requestId) {
        this.releaseSlot(requestId);
    }
    
    // For debugging/testing
    getStatus() {
        return {
            activeCounts: this.activeCounts,
            activeTotal: this.getActiveTotal(),
            maxTotal: this.maxTotal,
            maxPerType: this.maxPerType,
            queueLength: this.connectionQueue.length
        };
    }
}

export const connectionManager = new ConnectionManager();
