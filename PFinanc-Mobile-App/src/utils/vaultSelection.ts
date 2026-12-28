/** The vault entry the person tapped, handed from the list to the details screen (screens are routed by name only). */
export interface SelectedVaultItem { id: string; category: string; encryptedData: string; iv: string; authTag: string; updatedAt: string }
let selected: SelectedVaultItem | null = null;
export const selectVaultItem = (item: SelectedVaultItem | null) => { selected = item; };
export const getSelectedVaultItem = () => selected;
