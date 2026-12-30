// The Workbench builds do not package or play the upstream sponsorship track.
export const SPONSOR_BGM_BUNDLED_URL = '';
export function ensureSponsorBgmAudio(){ return new Audio(); }
export async function playSponsorBgmFromUserGesture(){}
export function pauseSponsorBgm(){}
export function setSponsorBgmMuted(_muted:boolean){}
