declare module 'react-native-razorpay' {
  type CheckoutOptions = {
    key: string;
    amount: string;
    currency: 'INR';
    name: string;
    description: string;
    order_id: string;
    prefill?: { contact?: string };
    theme?: { color?: string };
  };

  type CheckoutSuccess = {
    razorpay_payment_id: string;
    razorpay_signature: string;
  };

  export default class RazorpayCheckout {
    static open(options: CheckoutOptions): Promise<CheckoutSuccess>;
  }
}
