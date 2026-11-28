declare module "@nlpjs/similarity" {
  export class CosineSimilarity {
    similarity(left: string[], right: string[]): number;
  }
}
