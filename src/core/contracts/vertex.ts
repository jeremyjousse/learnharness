export interface VertexStatus {
	project: string;
	location: string;
	projectSource: "env" | "settings" | "none";
	locationSource: "env" | "settings" | "none";
	adcPresent: boolean;
	adcPath: string;
	adcSource: "env" | "default" | "none";
	ready: boolean;
}
