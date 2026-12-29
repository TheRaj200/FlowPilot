export const price = (amount: number) => '₹' + (amount / 100).toLocaleString('en-IN', {
  minimumFractionDigits: amount % 100 ? 2 : 0, maximumFractionDigits: 2,
})
